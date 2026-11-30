// SPDX-License-Identifier: Apache-2.0
// Generic record rules on top of @battalion/crud, as it is: field options the SDK keeps but does not act on, applied by
// a store wrapper. `unique: true` (no repeat across records), `slugFrom: "<field>"` (an empty value is made from that
// field), and a `beforeWrite` hook (change values before the check). Candidates for the SDK (GAPS.md #2, #3, #7).
import { fieldLabel, StoreError, type Collection, type CrudRecord, type RecordStore, type Values } from "@battalion/crud";

/** A url-safe name: lowercase letters and digits, words joined by "-", accents dropped, at most 80. */
export function slugify(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");
}

const empty = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

/** Fill every empty `slugFrom` field from its source field. */
export function fillSlugs(c: Collection, values: Values): Values {
  const out = { ...values };
  for (const f of c.fields) {
    const from = f.slugFrom;
    if (typeof from === "string" && empty(out[f.name]) && typeof out[from] === "string") {
      const s = slugify(out[from] as string);
      if (s) out[f.name] = s;
    }
  }
  return out;
}

/** Per `unique` field, why `values` may not be saved beside `records` (`exceptId` is skipped). Text ignores case. */
export function uniqueErrors(c: Collection, records: readonly CrudRecord[], values: Values, exceptId?: string): Record<string, string> {
  const errors: Record<string, string> = {};
  const norm = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : JSON.stringify(v));
  for (const f of c.fields) {
    const v = values[f.name];
    if (f.unique !== true || empty(v)) continue;
    if (records.some((r) => r.id !== exceptId && !empty(r[f.name]) && norm(r[f.name]) === norm(v)))
      errors[f.name] = `${fieldLabel(f)} "${String(v).trim()}" is already used`;
  }
  return errors;
}

export interface RuleOptions {
  /** Change the values of every create and update before the check (`current` is the stored record on an update). */
  beforeWrite?(values: Values, current: CrudRecord | undefined): Values;
}

/**
 * `store` with the collection's `slugFrom` and `unique` options and `beforeWrite` applied to every create and update.
 * A repeat is refused with code `invalid` and the field named (forms show it on the field). Uniqueness is checked
 * against a fresh list, so it is not atomic across two apps writing at the same instant.
 */
export function withRules(store: RecordStore, c: Collection, opts: RuleOptions = {}): RecordStore {
  const hasUnique = c.fields.some((f) => f.unique === true);
  const prepare = async (values: Values, current: CrudRecord | undefined) => {
    const v = fillSlugs(c, opts.beforeWrite ? opts.beforeWrite(values, current) : values);
    if (hasUnique) {
      const errors = uniqueErrors(c, (await store.list()).records, v, current?.id);
      if (Object.keys(errors).length) throw new StoreError("the record was not saved: " + Object.values(errors).join("; "), "invalid", errors);
    }
    return v;
  };
  const w: RecordStore = {
    where: store.where,
    list: () => store.list(),
    get: (id) => store.get(id),
    create: async (values) => store.create(await prepare(values, undefined)),
  };
  if (store.update) {
    const update = store.update.bind(store);
    w.update = async (id, values, o) => update(id, await prepare(values, await store.get(id)), o);
  }
  if (store.remove) w.remove = store.remove.bind(store);
  if (store.watch) w.watch = store.watch.bind(store);
  return w;
}

/** Records whose fields equal `where` (a list value: any of; a list field: holds it). For `useRecordList({records})`. */
export function whereRecords(records: readonly CrudRecord[], where: Readonly<Record<string, unknown>> | undefined): CrudRecord[] {
  const e = where ? Object.entries(where) : [];
  if (!e.length) return [...records];
  return records.filter((r) =>
    e.every(([k, want]) => {
      const wants = Array.isArray(want) ? want : [want];
      const haves = Array.isArray(r[k]) ? (r[k] as unknown[]) : [r[k]];
      return wants.some((x) => haves.includes(x));
    }),
  );
}
