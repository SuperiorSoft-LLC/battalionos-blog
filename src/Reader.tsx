// SPDX-License-Identifier: Apache-2.0
// The public reader: published posts only (the SDK's `where`), newest first, a few per page (the SDK's Pager), and one
// post on its own page with the Markdown body rendered by the SDK's markdown kind. Built on the headless list
// (`useRecordList`) and the provider's displays, so the reader looks like a blog and not like a table.
import { Pager, recordTitle, useCollection, useRecordList, type CrudRecord, type FieldDef } from "@battalion/crud";
import { useMemo, useState } from "react";
import { whereRecords } from "./ext/rules";

const PUBLISHED = { status: "published" } as const;

/** One field of a record drawn with the provider's display for it (an override or the kind's). */
function Field({ name, record }: { name: string; record: CrudRecord }) {
  const { collection, displayOf } = useCollection();
  const def = collection.fields.find((f) => f.name === name) as FieldDef;
  const Display = displayOf(def);
  return <Display def={def} value={record[name]} />;
}

function Byline({ post }: { post: CrudRecord }) {
  return (
    <p className="blog-byline">
      <Field name="publishedAt" record={post} /> · by <Field name="author" record={post} />
    </p>
  );
}

export function Reader() {
  const { collection, records, status, error } = useCollection();
  const published = useMemo(() => whereRecords(records, PUBLISHED), [records]);
  const list = useRecordList({ records: published, initialSort: "publishedAt", initialDir: "desc", pageSize: 4 });
  const [open, setOpen] = useState<string>();
  const post = records.find((r) => r.id === open && r.status === "published");
  if (post) return <PostPage post={post} onBack={() => setOpen(undefined)} />;

  return (
    <section className="blog-reader" aria-label="Published posts">
      {status === "loading" && <p className="bcrud-muted">Loading…</p>}
      {status === "error" && <p className="bcrud-banner" role="alert">{error}</p>}
      {status === "ready" && list.matched === 0 && <p className="bcrud-muted">Nothing published yet.</p>}
      {list.rows.map((r) => (
        <article key={r.id} className="bcrud-card blog-card" data-record={r.id}>
          <h2 className="blog-card-title">
            <a href={`#${String(r.slug ?? r.id)}`} onClick={(e) => (e.preventDefault(), setOpen(r.id))}>
              {recordTitle(collection, r)}
            </a>
          </h2>
          <Byline post={r} />
          {typeof r.excerpt === "string" && <p className="blog-excerpt">{r.excerpt}</p>}
          <Field name="tags" record={r} />
        </article>
      ))}
      {list.pages > 1 && <Pager list={list} />}
    </section>
  );
}

function PostPage({ post, onBack }: { post: CrudRecord; onBack(): void }) {
  const { collection } = useCollection();
  return (
    <article className="bcrud-card blog-post" data-record={post.id}>
      <button type="button" className="bcrud-button" onClick={onBack}>← All posts</button>
      <h1 className="blog-post-title">{recordTitle(collection, post)}</h1>
      <Byline post={post} />
      {typeof post.cover === "string" && <img className="blog-cover" src={post.cover} alt="" />}
      <Field name="body" record={post} />
      <footer className="blog-post-foot">
        <Field name="tags" record={post} />
      </footer>
    </article>
  );
}
