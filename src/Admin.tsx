// SPDX-License-Identifier: Apache-2.0
// The admin pages. Posts: a table filtered by status (the SDK's `where`), and beside it the chosen post with Edit and
// Delete; create, edit and the delete confirm open in a dialog. Which buttons show is the provider's `can` (the person's
// role); the SDK's guarded store refuses the same actions, so hiding a button is never the only guard. Authors: the same
// table, avatar and dialog patterns.
import {
  columnsOf, CreateView, DeleteView, EditView, RecordDetail, recordTitle, TableView, useCollection, useRecordList,
  type CrudRecord,
} from "@battalion/crud";
import { useEffect, useMemo, useState } from "react";
import type { Role } from "./blog";
import { useCan } from "./ext/access";
import { whereRecords } from "./ext/rules";
import { useAuthorNames } from "./Reader";
import { Avatar, Icon, Modal, StatusChip } from "./ui";

const COLUMNS = ["title", "status", "author", "publishedAt", "tags", "createdAt"];
const RIGHTS: Record<Role, string> = {
  admin: "Admin: every post, every action, and the authors.",
  editor: "Editor: every post, create, edit and delete.",
  author: "Author: published posts and your own drafts; you edit and delete only your own.",
  viewer: "Viewer: published posts only, no changes.",
};

const shortDay = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { dateStyle: "medium" });
};

type Mode = "view" | "new" | "edit" | "delete";

export function PostsAdmin({ role }: { role: Role }) {
  const { collection, records } = useCollection();
  const can = useCan();
  const names = useAuthorNames();
  const [status, setStatus] = useState("");
  const shownRecords = useMemo(() => whereRecords(records, status ? { status } : undefined), [records, status]);
  const list = useRecordList({ records: shownRecords, pageSize: 8 });
  const columns = useMemo(() => columnsOf(collection).filter((c) => COLUMNS.includes(c.key)), [collection]);
  const cells = useMemo(
    () => ({
      status: (r: CrudRecord) => <StatusChip value={r.status} />,
      author: (r: CrudRecord) => {
        const name = names.get(String(r.author));
        return name ? <span className="blog-cell-person"><Avatar name={name} size="sm" />{name}</span> : <span className="bcrud-empty">—</span>;
      },
      // One tag and "+n", like a chip group; the detail beside the table lists them all.
      tags: (r: CrudRecord) => {
        const t = Array.isArray(r.tags) ? r.tags.map(String) : [];
        if (!t.length) return <span className="bcrud-empty">—</span>;
        return (
          <span className="bcrud-tags" title={t.join(", ")}>
            <span className="bcrud-tag">{t[0]}</span>
            {t.length > 1 && <span className="bcrud-tag bl-tag-more">+{t.length - 1}</span>}
          </span>
        );
      },
      createdAt: (r: CrudRecord) => <time dateTime={r.createdAt}>{shortDay(r.createdAt)}</time>,
    }),
    [names],
  );
  const [sel, setSel] = useState<string>();
  const [mode, setMode] = useState<Mode>("view");
  const current = records.find((r) => r.id === sel);
  const open = (id: string | undefined, m: Mode = "view") => (setSel(id), setMode(m));
  const singular = collection.labelSingular.toLowerCase();

  return (
    <div className="blog-admin">
      <div className="blog-admin-main">
        <p className="blog-rights" data-testid="rights"><Icon name="info" size={18} />{RIGHTS[role]}</p>
        <div className="blog-toolbar">
          <label className="blog-filter">
            <span>Status</span>
            <select className="bcrud-input bl-select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="">All</option>
              <option value="draft">Drafts</option>
              <option value="published">Published</option>
            </select>
          </label>
          <span className="bcrud-muted blog-shown">{list.matched} shown</span>
          {can("create") && (
            <button type="button" className="bcrud-button bcrud-primary bl-btn-icon blog-new" onClick={() => open(sel, "new")}>
              <Icon name="plus" />New post
            </button>
          )}
        </div>
        <TableView list={list} columns={columns} cells={cells} selectedId={sel} onSelect={(r) => open(r.id)} empty="No posts you can see." />
      </div>
      <aside className="blog-admin-side">
        {!current ? (
          <div className="bcrud-card blog-side-empty">
            <span className="bl-modal-icon" data-tone="brand"><Icon name="file" /></span>
            <strong>No post chosen</strong>
            <p className="bcrud-muted">Choose a post in the table{can("create") ? ", or make a new one" : ""}.</p>
          </div>
        ) : (
          <section className="bcrud-card blog-detail" aria-label="Chosen post">
            <header className="blog-detail-head">
              <StatusChip value={current.status} />
              <h2 className="bcrud-title">{recordTitle(collection, current)}</h2>
            </header>
            <RecordDetail record={current} />
            <div className="bcrud-actions">
              {can("update", current) && (
                <button type="button" className="bcrud-button bl-btn-icon" onClick={() => setMode("edit")}><Icon name="edit" size={18} />Edit</button>
              )}
              {can("delete", current) && (
                <button type="button" className="bcrud-button bcrud-danger-outline bl-btn-icon" onClick={() => setMode("delete")}><Icon name="trash" size={18} />Delete</button>
              )}
              {!can("update", current) && !can("delete", current) && (
                <span className="bcrud-muted blog-readonly"><Icon name="lock" size={16} />Read only for you.</span>
              )}
            </div>
          </section>
        )}
      </aside>
      {mode === "new" && (
        <Modal title={`New ${singular}`} sub="Save it as a draft, or publish it now." icon="file" wide onClose={() => setMode("view")}>
          <CreateView heading={false} onCreated={(r) => open(r.id)} initial={{ status: "draft" }} />
        </Modal>
      )}
      {mode === "edit" && current && (
        <Modal title={`Edit ${singular}`} sub={recordTitle(collection, current)} icon="edit" wide onClose={() => setMode("view")}>
          <EditView heading={false} record={current} onSaved={() => setMode("view")} onCancel={() => setMode("view")} />
        </Modal>
      )}
      {mode === "delete" && current && (
        <Modal icon="trash" tone="danger" label={`Delete ${singular}`} onClose={() => setMode("view")}>
          <DeleteView record={current} onDeleted={() => open(undefined)} onCancel={() => setMode("view")} />
        </Modal>
      )}
    </div>
  );
}

/** The authors collection in the posts admin's look: a table with avatars, the chosen person beside it, and create, edit
 * and the delete confirm in a dialog. The app's person picker follows its changes. */
export function AuthorsAdmin({ onChanged }: { onChanged(): void }) {
  const { collection, records } = useCollection();
  useEffect(() => onChanged(), [records]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useRecordList({ pageSize: 8 });
  const columns = useMemo(() => columnsOf(collection), [collection]);
  const cells = useMemo(
    () => ({
      name: (r: CrudRecord) => <span className="blog-cell-person"><Avatar name={String(r.name ?? "")} size="sm" />{String(r.name ?? "")}</span>,
      role: (r: CrudRecord) => <span className="bl-chip" data-role={String(r.role)}><span className="bl-chip-dot" aria-hidden="true" />{ROLE_LABEL[String(r.role)] ?? String(r.role)}</span>,
    }),
    [],
  );
  const [sel, setSel] = useState<string>();
  const [mode, setMode] = useState<Mode>("view");
  const current = records.find((r) => r.id === sel);
  const open = (id: string | undefined, m: Mode = "view") => (setSel(id), setMode(m));
  return (
    <div className="blog-admin blog-authors">
      <div className="blog-admin-main">
        <div className="blog-toolbar">
          <span className="bcrud-muted blog-shown">{list.matched} {list.matched === 1 ? "author" : "authors"}</span>
          <button type="button" className="bcrud-button bcrud-primary bl-btn-icon blog-new" onClick={() => open(sel, "new")}>
            <Icon name="plus" />New author
          </button>
        </div>
        <TableView list={list} columns={columns} cells={cells} selectedId={sel} onSelect={(r) => open(r.id)} empty="No authors yet." />
      </div>
      <aside className="blog-admin-side">
        {!current ? (
          <div className="bcrud-card blog-side-empty">
            <span className="bl-modal-icon" data-tone="brand"><Icon name="info" /></span>
            <strong>No author chosen</strong>
            <p className="bcrud-muted">Choose an author in the table, or add a new one.</p>
          </div>
        ) : (
          <section className="bcrud-card blog-detail" aria-label="Chosen author">
            <header className="blog-detail-head blog-person-head">
              <Avatar name={String(current.name ?? "")} size="lg" />
              <h2 className="bcrud-title">{recordTitle(collection, current)}</h2>
            </header>
            <RecordDetail record={current} />
            <div className="bcrud-actions">
              <button type="button" className="bcrud-button bl-btn-icon" onClick={() => setMode("edit")}><Icon name="edit" size={18} />Edit</button>
              <button type="button" className="bcrud-button bcrud-danger-outline bl-btn-icon" onClick={() => setMode("delete")}><Icon name="trash" size={18} />Delete</button>
            </div>
          </section>
        )}
      </aside>
      {mode === "new" && (
        <Modal title="New author" sub="A person who can act on the blog." icon="plus" onClose={() => setMode("view")}>
          <CreateView heading={false} onCreated={(r) => open(r.id)} initial={{ role: "author" }} />
        </Modal>
      )}
      {mode === "edit" && current && (
        <Modal title="Edit author" sub={recordTitle(collection, current)} icon="edit" onClose={() => setMode("view")}>
          <EditView heading={false} record={current} onSaved={() => setMode("view")} onCancel={() => setMode("view")} />
        </Modal>
      )}
      {mode === "delete" && current && (
        <Modal icon="trash" tone="danger" label="Delete author" onClose={() => setMode("view")}>
          <DeleteView record={current} onDeleted={() => open(undefined)} onCancel={() => setMode("view")} />
        </Modal>
      )}
    </div>
  );
}

const ROLE_LABEL: Record<string, string> = { admin: "Admin", editor: "Editor", author: "Author", viewer: "Viewer" };
