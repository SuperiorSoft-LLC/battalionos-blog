// SPDX-License-Identifier: Apache-2.0
// Collection sync: the two interfaces the engine works against (BLOG-SYNC-1, DESIGN.md). Generic: no blog words here.
//   LocalStore        the app's own copy (DB 1): the safe copy and the migration source.
//   RemoteCollection  a server collection (DB 2), e.g. StarbaseCMS `/v1/c/<name>`.
// The storage behind each is an adapter's business (the owner: "keep it abstract for now").

/** Field values of one document (no id, no timestamps). */
export type Values = Record<string, unknown>;

/** One document as the sync sees it. `values` is null for a tombstone (a delete). */
export interface SyncDoc {
  /** The stable id, the same on every side. */
  uid: string;
  /** `<generation>-<hash>` (rev.ts). */
  rev: string;
  parentRev?: string;
  /** ISO time the rev was made. */
  updatedAt: string;
  deleted: boolean;
  values: Values | null;
}

/** A document on the server: a SyncDoc and whatever the server needs to address it again. */
export interface RemoteDoc extends SyncDoc {
  /** The server's own id of the document (not the uid). */
  remoteId?: string;
}

/** Where a revision came from. */
export type Origin = "local" | "remote" | "merge";

/** One entry of a document's history. */
export interface Revision {
  rev: string;
  parentRev?: string;
  at: string;
  origin: Origin;
  deleted: boolean;
  values: Values | null;
  /** For a merge: the other side's rev. */
  mergedFrom?: string;
  /** True when this version was kept beside the head (a conflict's other side), not made the head. */
  side?: boolean;
}

/** A post changed on both sides since the last sync: both versions, nothing overwritten. */
export interface Conflict {
  uid: string;
  local: SyncDoc;
  remote: RemoteDoc;
  at: string;
}

/** Everything a LocalStore holds, for export and import. */
export interface LocalBundle {
  format: "collection-sync/1";
  exportedAt: string;
  docs: unknown[];
}

export interface LocalStore {
  /** Every head, tombstones too. A record changed since its head becomes a new local rev here; a record that is gone
   *  becomes a tombstone rev. */
  scan(): Promise<SyncDoc[]>;
  /** Make `doc` the head (writes or removes the record). */
  write(doc: SyncDoc, origin: Exclude<Origin, "local">, opts?: { mergedFrom?: string }): Promise<void>;
  /** A new document made locally (Keep both): returns its head. */
  createLocal(values: Values): Promise<SyncDoc>;
  /** The revision chain of `uid`, newest first. */
  history(uid: string): Promise<Revision[]>;
  /** Keep a version that is not the head (a conflict's other side). */
  addRevision(uid: string, rev: Revision): Promise<void>;
  /** The last rev synced with remote `key`. */
  base(key: string, uid: string): Promise<string | undefined>;
  setBase(key: string, uid: string, rev: string | undefined): Promise<void>;
  conflicts(key: string): Promise<Conflict[]>;
  setConflict(key: string, uid: string, c: Conflict | undefined): Promise<void>;
  exportAll(): Promise<LocalBundle>;
  importAll(bundle: LocalBundle): Promise<{ imported: number }>;
}

/** What "test connection" found. */
export interface TestResult {
  ok: boolean;
  message: string;
  /** Documents seen on the first page, when it could list. */
  count?: number;
}

export interface RemoteCollection {
  /** The collection's identity (url + collection name): the sync bases are kept per key. */
  readonly key: string;
  /** Every document, tombstones too. */
  list(): Promise<RemoteDoc[]>;
  /** Create or replace the document `doc.uid`. `expect.rev` is the server rev the caller last saw (undefined: the
   *  document must not exist yet). Refuses with `RemoteConflictError` when the server holds something else. */
  put(doc: SyncDoc, expect: { rev?: string; remoteId?: string }): Promise<RemoteDoc>;
  test(): Promise<TestResult>;
}

/** The server holds a different version than the caller expected: nothing was written. */
export class RemoteConflictError extends Error {
  constructor(message: string, readonly current?: RemoteDoc) {
    super(message);
    this.name = "RemoteConflictError";
  }
}

/** The server refused or could not be reached; `status` is the HTTP status when there was one. */
export class RemoteError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
    this.name = "RemoteError";
  }
}
