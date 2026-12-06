// SPDX-License-Identifier: Apache-2.0
// Generic access control on top of @battalion/crud, as it is (no SDK change). An app says what the person may do as one
// function; `guardStore` applies it at the data, and `<PolicyProvider>` / `useCan()` let the app's views hide what is
// not allowed. Knows no users or roles: the app's `can` closes over its own. Candidate for the SDK (GAPS.md #1).
import { StoreError, type CrudRecord, type RecordStore, type Values } from "@battalion/crud";
import { createContext, useContext, type ReactNode } from "react";

export type CrudAction = "create" | "read" | "update" | "delete";

/** May the person do `action`? `record` is the stored record; `values` are the values about to be written (create,
 *  update). `create` with neither asks "may they create at all" (whether to show the form). */
export type Can = (action: CrudAction, record?: CrudRecord, values?: Values) => boolean;

export const allowAll: Can = () => true;

const forbidden = (action: CrudAction, id?: string) =>
  new StoreError(`you may not ${action} ${id ? `record "${id}"` : "records here"}`, "forbidden");

/** `store` with `can` applied: reads keep only readable records; writes are refused with code `forbidden` before
 *  anything is written. Keep the result stable (useMemo): views key their watches on the store. */
export function guardStore(store: RecordStore, can: Can): RecordStore {
  const g: RecordStore = {
    where: store.where,
    async list() {
      const r = await store.list();
      return { ...r, records: r.records.filter((x) => can("read", x)) };
    },
    async get(id) {
      const r = await store.get(id);
      return r && can("read", r) ? r : undefined;
    },
    async create(values) {
      if (!can("create", undefined, values)) throw forbidden("create");
      return store.create(values);
    },
  };
  if (store.update) {
    const update = store.update.bind(store);
    g.update = async (id, values, o) => {
      const cur = await store.get(id);
      if (cur && (!can("read", cur) || !can("update", cur, values))) throw forbidden("update", id);
      return update(id, values, o);
    };
  }
  if (store.remove) {
    const remove = store.remove.bind(store);
    g.remove = async (id) => {
      const cur = await store.get(id);
      if (cur && (!can("read", cur) || !can("delete", cur))) throw forbidden("delete", id);
      return remove(id);
    };
  }
  if (store.watch) g.watch = store.watch.bind(store);
  return g;
}

const Ctx = createContext<Can>(allowAll);

/** Gives `can` to the views under it (`useCan()`). Pair it with a `guardStore` store, so hiding is never the only guard. */
export function PolicyProvider({ can, children }: { can: Can; children: ReactNode }) {
  return <Ctx.Provider value={can}>{children}</Ctx.Provider>;
}
export const useCan = (): Can => useContext(Ctx);
