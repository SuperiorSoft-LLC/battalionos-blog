// SPDX-License-Identifier: Apache-2.0
// The admin pages. Posts: a table filtered by status (the SDK's `where`), and beside it the chosen post with Edit and
// Delete, or the create form. Which buttons show is the provider's `can` (the person's role); the SDK's guarded store
// refuses the same actions, so hiding a button is never the only guard. Authors: the SDK's ManageView as it is.
import {
  columnsOf, CreateView, DeleteView, EditView, ManageView, RecordDetail, recordTitle, TableView, useCollection, useRecordList,
} from "@battalion/crud";
import { useEffect, useMemo, useState } from "react";
import type { Role } from "./blog";
import { useCan } from "./ext/access";
import { whereRecords } from "./ext/rules";

const COLUMNS = ["title", "status", "author", "publishedAt", "tags", "createdAt"];
const RIGHTS: Record<Role, string> = {
  admin: "Admin: every post, every action, and the authors.",
  editor: "Editor: every post, create, edit and delete.",
  author: "Author: published posts and your own drafts; you edit and delete only your own.",
  viewer: "Viewer: published posts only, no changes.",
};

type Mode = "view" | "new" | "edit" | "delete";

export function PostsAdmin({ role }: { role: Role }) {
  const { collection, records } = useCollection();
  const can = useCan();
  const [status, setStatus] = useState("");
  const shownRecords = useMemo(() => whereRecords(records, status ? { status } : undefined), [records, status]);
  const list = useRecordList({ records: shownRecords, pageSize: 8 });
  const columns = useMemo(() => columnsOf(collection).filter((c) => COLUMNS.includes(c.key)), [collection]);
  const [sel, setSel] = useState<string>();
  const [mode, setMode] = useState<Mode>("view");
  const current = records.find((r) => r.id === sel);
  const open = (id: string | undefined, m: Mode = "view") => (setSel(id), setMode(m));

  return (
    <div className="blog-admin">
      <div className="blog-admin-main">
        <div className="blog-toolbar">
          <label className="blog-filter">
            <span>Status</span>
            <select className="bcrud-input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="">All</option>
              <option value="draft">Drafts</option>
              <option value="published">Published</option>
            </select>
          </label>
          <span className="bcrud-muted blog-shown">{list.matched} shown</span>
          <span className="blog-rights" data-testid="rights">{RIGHTS[role]}</span>
          {can("create") && (
            <button type="button" className="bcrud-button bcrud-primary" onClick={() => open(undefined, "new")}>
              New post
            </button>
          )}
        </div>
        <TableView list={list} columns={columns} selectedId={sel} onSelect={(r) => open(r.id)} empty="No posts you can see." />
      </div>
      <aside className="blog-admin-side">
        {mode === "new" ? (
          <>
            <CreateView heading onCreated={(r) => open(r.id)} initial={{ status: "draft" }} />
            <button type="button" className="bcrud-button" onClick={() => open(sel)}>Cancel</button>
          </>
        ) : !current ? (
          <p className="bcrud-card bcrud-muted">Choose a post in the table{can("create") ? ", or make a new one" : ""}.</p>
        ) : mode === "edit" ? (
          <EditView record={current} onSaved={() => setMode("view")} onCancel={() => setMode("view")} />
        ) : (
          <section className="bcrud-card" aria-label="Chosen post">
            <h2 className="bcrud-title">{recordTitle(collection, current)}</h2>
            <RecordDetail record={current} />
            {mode === "delete" ? (
              <DeleteView record={current} onDeleted={() => open(undefined)} onCancel={() => setMode("view")} />
            ) : (
              <div className="bcrud-actions">
                {can("update", current) && (
                  <button type="button" className="bcrud-button" onClick={() => setMode("edit")}>Edit</button>
                )}
                {can("delete", current) && (
                  <button type="button" className="bcrud-button bcrud-danger-outline" onClick={() => setMode("delete")}>Delete</button>
                )}
                {!can("update", current) && !can("delete", current) && <span className="bcrud-muted">Read only for you.</span>}
              </div>
            )}
          </section>
        )}
      </aside>
    </div>
  );
}

/** The authors collection with the SDK's own page; the app's person picker follows its changes. */
export function AuthorsAdmin({ onChanged }: { onChanged(): void }) {
  const { records } = useCollection();
  useEffect(() => onChanged(), [records]); // eslint-disable-line react-hooks/exhaustive-deps
  return <ManageView />;
}
