// SPDX-License-Identifier: Apache-2.0
// BLOG-SYNC-2: the sync's adapters over the OS capabilities a page has since OS-GAP-NET-1 (generic, no blog words):
// - `keystoreSecrets`: a SecretStore in the OS keystore (`keystore.*`): encrypted at rest, unlocked only in the OS's own
//   sheet. A secret still kept in the old (app store) SecretStore moves into the keystore on its first read.
// - `osFetch`: a `fetch` through the OS (`net.fetch`) to origins the person allowed at run time (`net.request_origin`, the
//   OS's own prompt). No CORS is needed and the server stays as it is. A background caller passes `ask: false`: it never
//   opens a prompt, it fails instead.
// - `osOffers`: which of these the OS gives this page (an older OS, a missing permission or a plain browser gives none).
import type { Bos, KeystoreApi, NetApi } from "@battalionos/app-api";
import type { SecretStore } from "./connections";

const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;
const needsUnlock = (e: unknown) => codeOf(e) === "locked" || codeOf(e) === "no_vault";

export interface KeystoreSecretsOptions {
  /** Record names are `<prefix><id>`. Default `sync/secret/`. */
  prefix?: string;
  /** Shown on the OS's unlock sheet. */
  reason?: string;
  /** Ask the person to unlock when the keystore is locked (false for a background run: it fails instead). Default true. */
  prompt?: boolean;
  /** The store secrets were kept in before; a secret found there moves into the keystore. */
  legacy?: SecretStore;
}

/** Secrets in the OS keystore. */
export function keystoreSecrets(ks: KeystoreApi, o: KeystoreSecretsOptions = {}): SecretStore {
  const prefix = o.prefix ?? "sync/secret/";
  const prompt = o.prompt ?? true;
  /** Run `f`; when the keystore is locked (or not made yet) ask the person once, then run it again. */
  const unlocked = async <T>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      if (!needsUnlock(e) || !prompt) throw e;
      if (!(await ks.ensureUnlocked(o.reason))) throw new Error("the BattalionOS keystore is locked; unlock it to use this connection");
      return f();
    }
  };
  return {
    where: "the BattalionOS keystore (encrypted; unlocked only in the OS's own sheet)",
    secure: true,
    async get(id) {
      const v = await unlocked(() => ks.getText(prefix + id));
      if (v !== undefined || !o.legacy) return v;
      const old = await o.legacy.get(id);
      if (old === undefined) return undefined;
      await ks.putText(prefix + id, old);
      await o.legacy.remove(id);
      return old;
    },
    set: (id, secret) => unlocked(() => ks.putText(prefix + id, secret)),
    async remove(id) {
      await unlocked(() => ks.remove(prefix + id));
      await o.legacy?.remove(id);
    },
  };
}

export interface OsFetchOptions {
  /** Shown on the OS's prompt ("<app> wants to connect to <origin>"). */
  reason?: string;
  /** Open the prompt for an origin not allowed yet (false for a background run: it fails instead). Default true. */
  ask?: boolean;
}

/** The person did not allow (or revoked) this app's connection to an origin. */
export class OriginRefused extends Error {
  constructor(readonly origin: string, revoked = false) {
    super(revoked ? `the connection to ${origin} was revoked in BattalionOS Settings` : `the connection to ${origin} was not allowed in BattalionOS`);
    this.name = "OriginRefused";
  }
}

/** A `fetch` through the OS to origins the person allowed. The first request to an origin asks (unless `ask: false`). */
export function osFetch(net: NetApi, o: OsFetchOptions = {}): typeof fetch {
  const allowed = new Set<string>();
  const inner = net.fetcher();
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const origin = new URL(url).origin;
    if (!allowed.has(origin)) {
      const held = (await net.origins()).some((g) => g.origin === origin);
      if (!held) {
        if (o.ask === false) throw new OriginRefused(origin);
        const r = await net.requestOrigin(url, o.reason);
        if (!r.granted) throw new OriginRefused(origin);
      }
      allowed.add(origin);
    }
    try {
      return await inner(input, init);
    } catch (e) {
      // Revoked in Settings since: forget it here too; the next person-started request asks again.
      if (codeOf(e) === "origin") {
        allowed.delete(origin);
        throw new OriginRefused(origin, true);
      }
      throw e;
    }
  }) as typeof fetch;
}

/** What the OS gives this page. Each is probed by one harmless call; a refusal or an older OS is "no". */
export interface OsOffers {
  keystore: boolean;
  net: boolean;
  schedule: boolean;
}

export async function osOffers(bos: Bos | undefined): Promise<OsOffers> {
  if (!bos || bos.backend !== "os") return { keystore: false, net: false, schedule: false };
  const ok = (p: Promise<unknown>) => p.then(() => true, () => false);
  const [keystore, net, schedule] = await Promise.all([ok(bos.keystore.status()), ok(bos.net.origins()), ok(bos.schedule.list())]);
  return { keystore, net, schedule };
}
