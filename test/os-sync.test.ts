// SPDX-License-Identifier: Apache-2.0
// BLOG-SYNC-2: the sync's OS adapters (keystore secrets, the OS fetch with its origin prompt, what the OS offers) and the
// background sync on the OS's wake, over a fake OS bridge (the vendored @battalionos/app-api client, OS-GAP-NET-1).
import { createBos, type Bos } from "@battalionos/app-api";
import { describe, expect, it } from "vitest";
import { autoMinutes, backgroundSync, LAST_AUTO_KEY, setAutoMinutes, startAutoSync, WAKE_NAME } from "../src/autoSync";
import { ACTIVE_KEY, appStoreSecrets, CONNECTIONS_KEY, keystoreSecrets, memoryMeta, memoryRecords, OriginRefused, osFetch, osOffers } from "../src/ext/sync";
import { makeSync } from "../src/sync";

/** A fake OS: the capability calls (`os_cap_call`) answered by `cap`, the store in memory, events pushed with `emit`. */
function fakeOs(cap: (cmd: string, args: Record<string, unknown>) => unknown) {
  const listeners = new Set<(m: Record<string, unknown>) => void>();
  const store = new Map<string, unknown>();
  const seen: string[] = [];
  const bos = createBos(
    {
      async send(cmd, args) {
        if (cmd === "os_cap_call") {
          seen.push(String(args.cmd));
          return cap(String(args.cmd), (args.args as Record<string, unknown>) ?? {});
        }
        if (cmd === "os_store_get") return store.get(String(args.key)) ?? null;
        if (cmd === "os_store_set") return void store.set(String(args.key), args.value);
        if (cmd === "os_store_delete") return store.delete(String(args.key));
        if (cmd === "os_store_list") return [...store.keys()];
        throw new Error(`'${cmd}' is not available [not_available]`);
      },
      listen(fn) {
        listeners.add(fn);
        return () => void listeners.delete(fn);
      },
    },
    "os",
  );
  return { bos, seen, store, emit: (m: Record<string, unknown>) => listeners.forEach((l) => l(m)) };
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

describe("keystoreSecrets", () => {
  it("keeps secrets in the keystore and moves an old one out of the app store", async () => {
    const vault = new Map<string, string>();
    const os = fakeOs((cmd, a) => {
      if (cmd === "keystore.value_put") return vault.set(String(a.name), String(a.value)), {};
      if (cmd === "keystore.value_get") {
        if (!vault.has(String(a.name))) throw new Error("no record [not-found]");
        return { value: vault.get(String(a.name)) };
      }
      if (cmd === "keystore.remove") return { removed: vault.delete(String(a.name)) };
      return {};
    });
    const meta = memoryMeta();
    const legacy = appStoreSecrets(meta);
    await legacy.set("c1", "old-password");
    const s = keystoreSecrets(os.bos.keystore, { legacy });
    expect(s.secure).toBe(true);
    expect(await s.get("c1")).toBe("old-password");
    expect(vault.get("sync/secret/c1")).toBe(b64("old-password"));
    expect(await legacy.get("c1")).toBeUndefined();
    await s.set("c2", "tok");
    expect(await s.get("c2")).toBe("tok");
    await s.remove("c2");
    expect(vault.has("sync/secret/c2")).toBe(false);
  });
  it("asks the OS to unlock for a person's action, never in the background", async () => {
    let unlocked = false;
    const os = fakeOs((cmd) => {
      if (cmd === "keystore.status") return { exists: true, unlocked };
      if (cmd === "keystore.unlock_prompt") return (unlocked = true), { asked: true, exists: true, unlocked: true };
      if (cmd === "keystore.value_get") {
        if (!unlocked) throw new Error("the keystore is locked [locked]");
        return { value: b64("pw") };
      }
      return {};
    });
    await expect(keystoreSecrets(os.bos.keystore, { prompt: false }).get("c1")).rejects.toMatchObject({ code: "locked" });
    expect(os.seen).not.toContain("keystore.unlock_prompt");
    expect(await keystoreSecrets(os.bos.keystore, { reason: "why" }).get("c1")).toBe("pw");
    expect(os.seen).toContain("keystore.unlock_prompt");
  });
});

describe("osFetch", () => {
  const net = (granted: boolean, held: string[] = []) => {
    const origins = new Set(held);
    return fakeOs((cmd, a) => {
      if (cmd === "net.origins") return { origins: [...origins].map((o) => ({ origin: o, localNet: true, insecure: true, grantedAt: 1 })) };
      if (cmd === "net.request_origin") {
        if (granted) origins.add(new URL(String(a.url)).origin);
        return { origin: new URL(String(a.url)).origin, granted, localNet: true, insecure: true, asked: true };
      }
      if (cmd === "net.fetch") {
        if (!origins.has(new URL(String(a.url)).origin)) throw new Error("app 'b' may not reach it [origin]");
        return { status: 200, statusText: "OK", headers: { etag: '"7"' }, body: '{"items":[]}', url: a.url };
      }
      return {};
    });
  };
  it("asks for an origin once, then fetches through the OS", async () => {
    const os = net(true);
    const f = osFetch(os.bos.net, { reason: "sync" });
    const r = await f("http://127.0.0.1:3000/api/v1/c/posts");
    expect(r.headers.get("etag")).toBe('"7"');
    await f("http://127.0.0.1:3000/api/v1/c/posts?cursor=x");
    expect(os.seen.filter((c) => c === "net.request_origin")).toHaveLength(1);
  });
  it("a refusal, a background run and a revoked grant all fail without reaching the server", async () => {
    await expect(osFetch(net(false).bos.net)("https://x.example/a")).rejects.toBeInstanceOf(OriginRefused);
    const quiet = net(true);
    await expect(osFetch(quiet.bos.net, { ask: false })("https://x.example/a")).rejects.toBeInstanceOf(OriginRefused);
    expect(quiet.seen).not.toContain("net.request_origin");
    const revoked = fakeOs((cmd) => {
      if (cmd === "net.origins") return { origins: [{ origin: "https://x.example", localNet: false, insecure: false, grantedAt: 1 }] };
      throw new Error("app 'b' may not reach https://x.example [origin]");
    });
    await expect(osFetch(revoked.bos.net)("https://x.example/a")).rejects.toThrow(/revoked/);
  });
});

describe("what the OS offers", () => {
  it("probes each capability; a plain browser or an older OS offers none", async () => {
    expect(await osOffers(undefined)).toEqual({ keystore: false, net: false, schedule: false });
    const os = fakeOs((cmd) => {
      if (cmd.startsWith("schedule.")) throw new Error("app 'b' has no 'schedule' permission in its manifest [permission]");
      return cmd === "net.origins" ? { origins: [] } : cmd === "keystore.status" ? { exists: false, unlocked: false } : {};
    });
    expect(await osOffers(os.bos)).toEqual({ keystore: true, net: true, schedule: false });
    const sync = makeSync(os.bos as Bos, memoryRecords() as never, { keystore: true, net: true, schedule: false });
    expect(sync.secrets.secure).toBe(true);
    expect(sync.fetch).toBeDefined();
    expect(makeSync(undefined, memoryRecords() as never).fetch).toBeUndefined();
  });
});

describe("the automatic sync", () => {
  const conn = { id: "c1", name: "Local", url: "http://127.0.0.1:3000/api", collection: "posts", auth: { kind: "none" } };
  it("is set at the OS and runs on the wake with the active connection, quietly", async () => {
    const calls: string[] = [];
    const os = fakeOs((cmd, a) => {
      if (cmd === "schedule.every") return calls.push(`every ${String(a.minutes)} ${String(a.name)}`), {};
      if (cmd === "schedule.cancel") return calls.push("cancel"), { cancelled: true };
      if (cmd === "net.origins") return { origins: [] };
      return {};
    });
    const sync = makeSync(os.bos as Bos, memoryRecords() as never, { keystore: false, net: true, schedule: true });
    await setAutoMinutes(os.bos as Bos, sync, 15);
    expect(await autoMinutes(sync)).toBe(15);
    expect(calls).toEqual([`every 15 ${WAKE_NAME}`]);
    await sync.settings.set(CONNECTIONS_KEY, [conn]);
    await sync.settings.set(ACTIVE_KEY, "c1");
    const results: unknown[] = [];
    const stop = startAutoSync(os.bos as Bos, sync, (r) => results.push(r));
    os.emit({ bos: 1, event: "os_schedule", name: "another" });
    os.emit({ bos: 1, event: "os_schedule", name: WAKE_NAME });
    for (let i = 0; i < 50 && results.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    stop();
    // The origin was never allowed: the background run fails and says so, and it never opened the OS prompt.
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ why: "schedule", ok: false });
    expect(String((results[0] as { error: string }).error)).toMatch(/not allowed/);
    expect(os.seen).not.toContain("net.request_origin");
    expect(await sync.settings.get(LAST_AUTO_KEY)).toMatchObject({ ok: false });
    await setAutoMinutes(os.bos as Bos, sync, 0);
    expect(calls.at(-1)).toBe("cancel");
  });
  it("says when there is no active connection", async () => {
    const sync = makeSync(undefined, memoryRecords() as never);
    expect(await backgroundSync(sync, "network")).toMatchObject({ ok: false, error: "no active connection", why: "network" });
  });
});
