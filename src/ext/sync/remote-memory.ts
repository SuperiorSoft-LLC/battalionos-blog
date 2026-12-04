// SPDX-License-Identifier: Apache-2.0
// A RemoteCollection in memory: tests, and a stand-in server for a plain page. It keeps the same promise as a real one:
// `put` refuses when the server's rev is not the one the caller expected.
import { RemoteConflictError, type RemoteCollection, type RemoteDoc, type SyncDoc } from "./types";

export interface MemoryRemote extends RemoteCollection {
  /** Change a document as if someone else did on the server (tests). */
  edit(uid: string, change: (d: RemoteDoc) => RemoteDoc): void;
  /** Delete a document outright, as a server admin would (no tombstone). */
  drop(uid: string): void;
  docs(): RemoteDoc[];
}

export function memoryRemote(key = "memory:posts"): MemoryRemote {
  const m = new Map<string, RemoteDoc>();
  let n = 0;
  const copy = <T>(x: T): T => structuredClone(x);
  return {
    key,
    async list() {
      return [...m.values()].map(copy);
    },
    async put(doc: SyncDoc, expect) {
      const cur = m.get(doc.uid);
      if ((cur?.rev ?? undefined) !== expect.rev) throw new RemoteConflictError(`"${doc.uid}" changed on the server`, cur && copy(cur));
      const next: RemoteDoc = { ...copy(doc), remoteId: cur?.remoteId ?? `m${++n}` };
      if (doc.deleted && cur) next.values = null;
      m.set(doc.uid, next);
      return copy(next);
    },
    async test() {
      return { ok: true, message: `Connected (memory, ${m.size} documents)`, count: m.size };
    },
    edit(uid, change) {
      const cur = m.get(uid);
      if (!cur) throw new Error(`no document "${uid}"`);
      m.set(uid, change(copy(cur)));
    },
    drop(uid) {
      m.delete(uid);
    },
    docs: () => [...m.values()].map(copy),
  };
}
