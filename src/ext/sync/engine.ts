// SPDX-License-Identifier: Apache-2.0
// The sync engine: push and pull between a LocalStore and a RemoteCollection, both ways, by revs (DESIGN.md "The sync").
// A document changed on both sides since the last sync is never overwritten: both versions are kept and it waits in the
// conflict list until a person picks (resolveConflict).
import { contentHash, nextRev } from "./rev";
import { RemoteConflictError, type Conflict, type LocalStore, type RemoteCollection, type RemoteDoc, type SyncDoc, type Values } from "./types";

export interface SyncReport {
  pushed: string[];
  pulled: string[];
  /** Deleted here because the server deleted them. */
  deletedLocal: string[];
  /** Tombstones pushed to the server. */
  deletedRemote: string[];
  /** Same content on both sides with different revs: joined without a conflict. */
  converged: string[];
  /** Open conflicts after this run (new and still open). */
  conflicts: string[];
  errors: { uid: string; message: string }[];
  /** The server collection was empty: every local document was pushed. */
  fullPush: boolean;
}

export interface SyncOptions {
  now?: () => Date;
}

const sameContent = (a: SyncDoc, b: SyncDoc) => contentHash(a.values, a.deleted) === contentHash(b.values, b.deleted);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One sync run. Each document is handled on its own: one refusal is reported and the rest go on. */
export async function syncOnce(local: LocalStore, remote: RemoteCollection, opts: SyncOptions = {}): Promise<SyncReport> {
  const now = () => (opts.now?.() ?? new Date()).toISOString();
  const key = remote.key;
  const report: SyncReport = { pushed: [], pulled: [], deletedLocal: [], deletedRemote: [], converged: [], conflicts: [], errors: [], fullPush: false };

  const locals = new Map((await local.scan()).map((d) => [d.uid, d]));
  const remotes = new Map((await remote.list()).map((d) => [d.uid, d]));
  const open = new Map((await local.conflicts(key)).map((c) => [c.uid, c]));

  // An empty server collection never deletes anything here: it is a new (or emptied) collection, so push everything.
  if (remotes.size === 0) {
    for (const uid of locals.keys()) {
      if (await local.base(key, uid)) {
        report.fullPush = true;
        await local.setBase(key, uid, undefined);
      }
    }
    if (locals.size > 0) report.fullPush = true;
  }

  const uids = [...new Set([...locals.keys(), ...remotes.keys()])].sort();
  for (const uid of uids) {
    const L = locals.get(uid);
    const R = remotes.get(uid);
    try {
      const B = await local.base(key, uid);
      await step(uid, L, R, B);
    } catch (e) {
      report.errors.push({ uid, message: msg(e) });
    }
  }
  return report;

  async function push(L: SyncDoc, R: RemoteDoc | undefined): Promise<void> {
    try {
      await remote.put(L, { rev: R?.rev, remoteId: R?.remoteId });
    } catch (e) {
      if (e instanceof RemoteConflictError && e.current) return conflict(L, e.current);
      throw e;
    }
    await local.setBase(key, L.uid, L.rev);
    (L.deleted ? report.deletedRemote : report.pushed).push(L.uid);
  }

  async function pull(R: RemoteDoc, L: SyncDoc | undefined): Promise<void> {
    await local.write(R, "remote");
    await local.setBase(key, R.uid, R.rev);
    if (R.deleted) {
      if (L && !L.deleted) report.deletedLocal.push(R.uid);
    } else report.pulled.push(R.uid);
  }

  async function conflict(L: SyncDoc, R: RemoteDoc): Promise<void> {
    await local.addRevision(L.uid, { rev: R.rev, parentRev: R.parentRev, at: R.updatedAt, origin: "remote", deleted: R.deleted, values: R.values });
    const c: Conflict = { uid: L.uid, local: L, remote: R, at: now() };
    await local.setConflict(key, L.uid, c);
    report.conflicts.push(L.uid);
  }

  async function step(uid: string, L: SyncDoc | undefined, R: RemoteDoc | undefined, B: string | undefined): Promise<void> {
    const wasOpen = open.get(uid);
    if (L && R) {
      if (L.rev === R.rev && !sameContent(L, R)) {
        // Edited on the server by hand (another client, the CMS admin) without a new rev; this side has not changed
        // since (a local edit always makes a new rev), so take the server's content.
        return pull(R, L);
      }
      if (L.rev === R.rev) {
        if (B !== L.rev) await local.setBase(key, uid, L.rev);
        if (wasOpen) await local.setConflict(key, uid, undefined);
        return;
      }
      if (sameContent(L, R)) {
        // Joined: take the server's rev here so both sides name the same version.
        await local.write(R, "remote");
        await local.setBase(key, uid, R.rev);
        if (wasOpen) await local.setConflict(key, uid, undefined);
        report.converged.push(uid);
        return;
      }
      if (wasOpen) {
        // Still waiting for a pick: refresh both sides if either moved.
        if (wasOpen.local.rev !== L.rev || wasOpen.remote.rev !== R.rev) return conflict(L, R);
        report.conflicts.push(uid);
        return;
      }
      if (B !== undefined && R.rev === B) {
        // The server still names the base rev; did its content change by hand since? Then both sides changed.
        const baseRev = (await local.history(uid)).find((h) => h.rev === B);
        if (baseRev && contentHash(baseRev.values, baseRev.deleted) !== contentHash(R.values, R.deleted)) return conflict(L, R);
        return push(L, R);
      }
      if (B !== undefined && L.rev === B) return pull(R, L);
      return conflict(L, R);
    }
    if (L && !R) {
      if (B === undefined) {
        if (!L.deleted) await push(L, undefined);
        return;
      }
      // The server document is gone (deleted by hand on the server): follow it unless there was an edit here since.
      if (L.deleted) return local.setBase(key, uid, undefined);
      if (L.rev === B) {
        const tomb: SyncDoc = { uid, rev: nextRev(null, true, L.rev), parentRev: L.rev, updatedAt: now(), deleted: true, values: null };
        await local.write(tomb, "remote");
        await local.setBase(key, uid, undefined);
        report.deletedLocal.push(uid);
        return;
      }
      await local.setBase(key, uid, undefined);
      return push(L, undefined);
    }
    if (!L && R) {
      if (R.deleted) return; // a tombstone of something never seen here
      return pull(R, undefined);
    }
  }
}

/** How a person settles a conflict. */
export type Resolution =
  | { kind: "local" }
  | { kind: "remote" }
  /** The server version takes the uid; the local version becomes a new document made by `copy` (e.g. a new title). */
  | { kind: "both"; copy: (values: Values) => Values }
  /** Field values the person put together from both sides. */
  | { kind: "manual"; values: Values };

/** Settle the open conflict of `uid` and write the result to both sides. A server that moved again in between refuses
 *  with RemoteConflictError and the conflict stays open (sync again and pick again). */
export async function resolveConflict(local: LocalStore, remote: RemoteCollection, uid: string, how: Resolution, opts: SyncOptions = {}): Promise<void> {
  const now = () => (opts.now?.() ?? new Date()).toISOString();
  const key = remote.key;
  const c = (await local.conflicts(key)).find((x) => x.uid === uid);
  if (!c) throw new Error(`no open conflict for "${uid}"`);
  const { local: L, remote: R } = c;

  if (how.kind === "remote") {
    await local.write(R, "remote");
    await local.setBase(key, uid, R.rev);
    await local.setConflict(key, uid, undefined);
    return;
  }

  if (how.kind === "both") {
    if (!L.deleted && L.values) {
      const copy = await local.createLocal(how.copy(L.values));
      await remote.put(copy, {});
      await local.setBase(key, copy.uid, copy.rev);
    }
    await local.write(R, "remote");
    await local.setBase(key, uid, R.rev);
    await local.setConflict(key, uid, undefined);
    return;
  }

  const values = how.kind === "manual" ? how.values : L.values;
  const deleted = how.kind === "manual" ? false : L.deleted;
  const merged: SyncDoc = { uid, rev: nextRev(deleted ? null : values, deleted, L.rev, R.rev), parentRev: L.rev, updatedAt: now(), deleted, values: deleted ? null : values };
  // The local write first: it runs the store's own checks, so a bad manual merge is refused before the server sees it.
  await local.write(merged, "merge", { mergedFrom: R.rev });
  await remote.put(merged, { rev: R.rev, remoteId: R.remoteId });
  await local.setBase(key, uid, merged.rev);
  await local.setConflict(key, uid, undefined);
}

/** One field of a side-by-side diff. */
export interface FieldDiff {
  field: string;
  local: unknown;
  remote: unknown;
  same: boolean;
}

/** The fields of two versions side by side, in `order` first, then the rest by name. */
export function diffFields(a: Values | null, b: Values | null, order: readonly string[] = []): FieldDiff[] {
  const x = a ?? {};
  const y = b ?? {};
  const names = new Set([...Object.keys(x), ...Object.keys(y)]);
  const sorted = [...order.filter((n) => names.has(n)), ...[...names].filter((n) => !order.includes(n)).sort()];
  return sorted.map((field) => ({ field, local: x[field], remote: y[field], same: contentHash({ v: x[field] ?? null }, false) === contentHash({ v: y[field] ?? null }, false) }));
}
