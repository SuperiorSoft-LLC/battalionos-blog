// SPDX-License-Identifier: Apache-2.0
// LocalStore over what the app already has: the records stay in its record store (the shared collection, unchanged), and
// the sync's bookkeeping (uid, rev chain, bases per remote, tombstones, conflicts) is one key per document in a key/value
// `MetaStore` (the OS's per-app store under the OS, memory in tests). Another storage = another LocalStore; the engine
// does not change (DESIGN.md "Local storage format").
import { contentHash, nextRev } from "./rev";
import type { Conflict, LocalBundle, LocalStore, Origin, Revision, SyncDoc, Values } from "./types";

/** A key/value store: the shape of the OS's per-app store (`bos.store`). */
export interface MetaStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean | void>;
  list(prefix?: string): Promise<string[]>;
}

/** One stored record: an id, its timestamps and its field values. */
export interface StoredRecord {
  id: string;
  createdAt?: string;
  updatedAt?: string;
  [field: string]: unknown;
}

/** The record calls the sync needs (a subset of @battalion/crud's RecordStore). */
export interface Records {
  list(): Promise<{ records: StoredRecord[] }>;
  create(values: Values): Promise<StoredRecord>;
  update?(id: string, values: Values): Promise<StoredRecord>;
  remove?(id: string): Promise<void>;
}

interface Head {
  rev: string;
  parentRev?: string;
  /** The content hash of the record as stored (after the store's own checks). */
  hash: string;
  at: string;
  deleted: boolean;
}

/** The bookkeeping of one document (MetaStore key `<prefix>.doc.<uid>`). */
export interface MetaDoc {
  uid: string;
  localId?: string;
  head: Head;
  history: Revision[];
  bases: Record<string, string>;
  conflicts: Record<string, Conflict>;
}

export interface RecordLocalOptions {
  /** Revisions kept per document, newest first (the head included). A setting; default 20. */
  maxRevisions?: number;
  /** The MetaStore key prefix. Default `sync`. */
  prefix?: string;
  now?: () => Date;
}

const META_KEYS = new Set(["id", "createdAt", "updatedAt"]);

/** A record's field values: everything but its id and timestamps. */
export function valuesOf(r: StoredRecord): Values {
  const v: Values = {};
  for (const [k, x] of Object.entries(r)) if (!META_KEYS.has(k) && x !== undefined) v[k] = x;
  return v;
}

const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;

export function recordLocalStore(records: Records, meta: MetaStore, opts: RecordLocalOptions = {}): LocalStore {
  const max = Math.max(1, opts.maxRevisions ?? 20);
  const prefix = (opts.prefix ?? "sync") + ".doc.";
  const now = () => (opts.now?.() ?? new Date()).toISOString();
  const keyOf = (uid: string) => prefix + uid;

  async function all(): Promise<MetaDoc[]> {
    const keys = await meta.list(prefix);
    const docs = await Promise.all(keys.map((k) => meta.get<MetaDoc>(k)));
    return docs.filter((d): d is MetaDoc => !!d && typeof d.uid === "string" && !!d.head);
  }
  const load = (uid: string) => meta.get<MetaDoc>(keyOf(uid));
  const save = (d: MetaDoc) => meta.set(keyOf(d.uid), d);
  const trim = (h: Revision[]) => h.slice(0, max);

  function headDoc(d: MetaDoc, values: Values | null): SyncDoc {
    return { uid: d.uid, rev: d.head.rev, parentRev: d.head.parentRev, updatedAt: d.head.at, deleted: d.head.deleted, values: d.head.deleted ? null : values };
  }

  /** A new local revision of `d` with `values` (null: a delete). */
  function bump(d: MetaDoc, values: Values | null, at: string): void {
    const deleted = values === null;
    const parentRev = d.head.rev || undefined;
    const rev = nextRev(values, deleted, parentRev);
    d.head = { rev, parentRev, hash: contentHash(values, deleted), at, deleted };
    d.history = trim([{ rev, parentRev, at, origin: "local", deleted, values }, ...d.history]);
  }

  function fresh(uid: string, localId: string, values: Values, at: string): MetaDoc {
    const rev = nextRev(values, false, undefined);
    return {
      uid, localId, bases: {}, conflicts: {},
      head: { rev, hash: contentHash(values, false), at, deleted: false },
      history: [{ rev, at, origin: "local", deleted: false, values }],
    };
  }

  async function recordsById(): Promise<Map<string, StoredRecord>> {
    return new Map((await records.list()).records.map((r) => [r.id, r]));
  }

  return {
    async scan() {
      const at = now();
      const recs = await recordsById();
      const metas = await all();
      const byLocal = new Map(metas.filter((m) => m.localId).map((m) => [m.localId!, m]));
      const out: SyncDoc[] = [];
      for (const r of recs.values()) {
        const values = valuesOf(r);
        let d = byLocal.get(r.id);
        if (!d) {
          d = fresh(r.id, r.id, values, at);
          await save(d);
        } else if (d.head.deleted || d.head.hash !== contentHash(values, false)) {
          bump(d, values, at);
          await save(d);
        }
        out.push(headDoc(d, values));
      }
      for (const d of metas) {
        if (d.localId && recs.has(d.localId)) continue;
        if (!d.head.deleted) {
          bump(d, null, at);
          await save(d);
        }
        out.push(headDoc(d, null));
      }
      return out;
    },

    async write(doc, origin, o) {
      const d: MetaDoc = (await load(doc.uid)) ?? {
        uid: doc.uid, bases: {}, conflicts: {}, history: [], head: { rev: "", hash: "", at: doc.updatedAt, deleted: true },
      };
      const recs = await recordsById();
      const cur = d.localId ? recs.get(d.localId) : undefined;
      let stored: Values | null = null;
      if (doc.deleted || doc.values === null) {
        if (cur) {
          if (!records.remove) throw new Error("this record store cannot remove records");
          await records.remove(cur.id).catch((e) => {
            if (codeOf(e) !== "not_found") throw e;
          });
        }
      } else if (cur && contentHash(valuesOf(cur), false) === contentHash(doc.values, false)) {
        stored = valuesOf(cur); // same content: nothing to write
      } else if (cur) {
        if (!records.update) throw new Error("this record store cannot change records");
        stored = valuesOf(await records.update(cur.id, doc.values));
      } else {
        const r = await records.create(doc.values);
        d.localId = r.id;
        stored = valuesOf(r);
      }
      const deleted = stored === null;
      d.head = { rev: doc.rev, parentRev: doc.parentRev, hash: contentHash(stored, deleted), at: doc.updatedAt, deleted };
      const rev: Revision = { rev: doc.rev, parentRev: doc.parentRev, at: doc.updatedAt, origin: origin as Origin, deleted, values: stored };
      if (o?.mergedFrom) rev.mergedFrom = o.mergedFrom;
      d.history = trim([rev, ...d.history.filter((h) => h.rev !== doc.rev)]);
      await save(d);
    },

    async createLocal(values) {
      const r = await records.create(values);
      const d = fresh(r.id, r.id, valuesOf(r), now());
      await save(d);
      return headDoc(d, valuesOf(r));
    },

    async history(uid) {
      return (await load(uid))?.history ?? [];
    },

    async addRevision(uid, rev) {
      const d = await load(uid);
      // The same rev with other content is a different version (a server document edited by hand keeps its rev).
      const same = (h: Revision) => h.rev === rev.rev && contentHash(h.values, h.deleted) === contentHash(rev.values, rev.deleted);
      if (!d || d.history.some(same)) return;
      d.history = trim([d.history[0]!, { ...rev, side: true }, ...d.history.slice(1)].filter(Boolean));
      await save(d);
    },

    async base(key, uid) {
      return (await load(uid))?.bases[key];
    },

    async setBase(key, uid, rev) {
      const d = await load(uid);
      if (!d) return;
      if (rev === undefined) delete d.bases[key];
      else d.bases[key] = rev;
      await save(d);
    },

    async conflicts(key) {
      return (await all()).map((d) => d.conflicts?.[key]).filter((c): c is Conflict => !!c);
    },

    async setConflict(key, uid, c) {
      const d = await load(uid);
      if (!d) return;
      d.conflicts ??= {};
      if (c) d.conflicts[key] = c;
      else delete d.conflicts[key];
      await save(d);
    },

    async exportAll(): Promise<LocalBundle> {
      const recs = await recordsById();
      const docs = (await all()).map((m) => ({ meta: m, record: m.localId ? recs.get(m.localId) ?? null : null }));
      return { format: "collection-sync/1", exportedAt: now(), docs };
    },

    async importAll(bundle) {
      if (bundle?.format !== "collection-sync/1" || !Array.isArray(bundle.docs)) throw new Error("not a collection-sync export (format collection-sync/1)");
      const recs = await recordsById();
      let imported = 0;
      for (const item of bundle.docs as { meta?: MetaDoc; record?: StoredRecord | null }[]) {
        const m = item?.meta;
        if (!m || typeof m.uid !== "string" || !m.head) continue;
        const mine = await load(m.uid);
        const target = mine?.localId && recs.get(mine.localId);
        const d: MetaDoc = { ...m, bases: { ...(m.bases ?? {}) }, conflicts: { ...(m.conflicts ?? {}) }, localId: undefined };
        if (item.record && !m.head.deleted) {
          const values = valuesOf(item.record);
          const r = target && records.update ? await records.update(target.id, values) : await records.create(values);
          d.localId = r.id;
          d.head = { ...d.head, hash: contentHash(valuesOf(r), false) };
        } else if (target && records.remove) {
          await records.remove(target.id);
        }
        await save(d);
        imported++;
      }
      return { imported };
    },
  };
}

/** A MetaStore in memory (tests, a plain page). */
export function memoryMeta(): MetaStore & { dump(): Record<string, unknown> } {
  const m = new Map<string, string>();
  return {
    async get<T>(key: string) {
      const v = m.get(key);
      return v === undefined ? undefined : (JSON.parse(v) as T);
    },
    async set(key, value) {
      if (value === null || value === undefined) m.delete(key);
      else m.set(key, JSON.stringify(value));
    },
    async delete(key) {
      return m.delete(key);
    },
    async list(prefix = "") {
      return [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
    },
    dump: () => Object.fromEntries([...m].map(([k, v]) => [k, JSON.parse(v)])),
  };
}

let counter = 0;
/** Records in memory with no checks (tests). */
export function memoryRecords(): Records & { all(): StoredRecord[] } {
  const m = new Map<string, StoredRecord>();
  const t = () => new Date().toISOString();
  return {
    async list() {
      return { records: [...m.values()].map((r) => ({ ...r })) };
    },
    async create(values) {
      const id = `r${(++counter).toString(36).padStart(6, "0")}`;
      const r = { ...structuredClone(values), id, createdAt: t(), updatedAt: t() };
      m.set(id, r);
      return { ...r };
    },
    async update(id, values) {
      const cur = m.get(id);
      if (!cur) throw Object.assign(new Error(`no record "${id}"`), { code: "not_found" });
      const r = { ...structuredClone(values), id, createdAt: cur.createdAt, updatedAt: t() };
      m.set(id, r);
      return { ...r };
    },
    async remove(id) {
      if (!m.delete(id)) throw Object.assign(new Error(`no record "${id}"`), { code: "not_found" });
    },
    all: () => [...m.values()],
  };
}
