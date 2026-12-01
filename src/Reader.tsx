// SPDX-License-Identifier: Apache-2.0
// The public reader: published posts only (the SDK's `where`), newest first, a few per page (the SDK's Pager), and one
// post on its own page with the Markdown body rendered by the SDK's markdown kind. Built on the headless list
// (`useRecordList`) and the provider's displays, so the reader looks like a blog and not like a table.
import { Pager, recordTitle, useCollection, useRecordList, useRelationChoices, type CrudRecord, type FieldDef } from "@battalion/crud";
import { useMemo, useState } from "react";
import { whereRecords } from "./ext/rules";
import { Avatar, Cover, Icon } from "./ui";

const PUBLISHED = { status: "published" } as const;

/** One field of a record drawn with the provider's display for it (an override or the kind's). */
function Field({ name, record }: { name: string; record: CrudRecord }) {
  const { collection, displayOf } = useCollection();
  const def = collection.fields.find((f) => f.name === name) as FieldDef;
  const Display = displayOf(def);
  return <Display def={def} value={record[name]} />;
}

/** Author id -> name, from the relation source the app gives (one fetch for the whole page). */
export function useAuthorNames(): Map<string, string> {
  const { choices } = useRelationChoices("authors");
  return useMemo(() => new Map((choices ?? []).map((c) => [c.id, c.title])), [choices]);
}

function Byline({ post, names }: { post: CrudRecord; names: Map<string, string> }) {
  return (
    <div className="blog-byline">
      <Avatar name={names.get(String(post.author))} />
      <span className="blog-byline-text">
        <span className="blog-byline-name"><Field name="author" record={post} /></span>
        <span className="blog-byline-date"><Field name="publishedAt" record={post} /></span>
      </span>
    </div>
  );
}

const slugOf = (r: CrudRecord) => String(r.slug ?? r.id);

export function Reader() {
  const { collection, records, status, error } = useCollection();
  const names = useAuthorNames();
  const published = useMemo(() => whereRecords(records, PUBLISHED), [records]);
  const list = useRecordList({ records: published, initialSort: "publishedAt", initialDir: "desc", pageSize: 4 });
  const [open, setOpen] = useState<string>();
  const post = records.find((r) => r.id === open && r.status === "published");
  if (post) return <PostPage post={post} names={names} onBack={() => setOpen(undefined)} />;

  return (
    <section className="blog-reader" aria-label="Published posts">
      <header className="blog-hero">
        <p className="blog-kicker">Our blog</p>
        <h2 className="blog-hero-title">Latest posts</h2>
        <p className="blog-hero-sub">
          {status === "ready" ? `${list.matched} published ${list.matched === 1 ? "post" : "posts"}, newest first.` : "News, how-tos and notes."}
        </p>
      </header>
      {status === "loading" && (
        <div className="blog-state" role="status"><span className="blog-spinner" aria-hidden="true" />Loading posts…</div>
      )}
      {status === "error" && <p className="bcrud-banner" role="alert">{error}</p>}
      {status === "ready" && list.matched === 0 && (
        <div className="blog-state blog-empty">
          <span className="bl-modal-icon" data-tone="brand"><Icon name="file" /></span>
          <strong>Nothing published yet</strong>
          <span>Published posts show here.</span>
        </div>
      )}
      <div className={list.page === 0 ? "blog-grid blog-grid-first" : "blog-grid"}>
        {list.rows.map((r, i) => (
          <article key={r.id} className={list.page === 0 && i === 0 ? "blog-card blog-card-featured" : "blog-card"} data-record={r.id}>
            <a className="blog-card-cover" href={`#${slugOf(r)}`} tabIndex={-1} aria-hidden="true" onClick={(e) => (e.preventDefault(), setOpen(r.id))}>
              <Cover src={r.cover} seed={slugOf(r)} />
            </a>
            <div className="blog-card-body">
              {Array.isArray(r.tags) && r.tags.length > 0 && <div className="blog-card-tags"><Field name="tags" record={r} /></div>}
              <div className="blog-card-head">
                <h3 className="blog-card-title">
                  <a href={`#${slugOf(r)}`} onClick={(e) => (e.preventDefault(), setOpen(r.id))}>
                    {recordTitle(collection, r)}
                  </a>
                </h3>
                <span className="blog-card-arrow"><Icon name="arrow" size={22} /></span>
              </div>
              {typeof r.excerpt === "string" && <p className="blog-excerpt">{r.excerpt}</p>}
              <Byline post={r} names={names} />
            </div>
          </article>
        ))}
      </div>
      {list.pages > 1 && <Pager list={list} />}
    </section>
  );
}

function PostPage({ post, names, onBack }: { post: CrudRecord; names: Map<string, string>; onBack(): void }) {
  const { collection } = useCollection();
  return (
    <article className="blog-post" data-record={post.id}>
      <button type="button" className="bl-btn bl-btn-link blog-back" onClick={onBack}>
        <Icon name="left" size={18} /> All posts
      </button>
      <header className="blog-post-head">
        <p className="blog-kicker">Published <Field name="publishedAt" record={post} /></p>
        <h1 className="blog-post-title">{recordTitle(collection, post)}</h1>
        {typeof post.excerpt === "string" && <p className="blog-post-lead">{post.excerpt}</p>}
        <Byline post={post} names={names} />
      </header>
      <Cover src={post.cover} seed={slugOf(post)} className="blog-post-cover" />
      <div className="blog-post-body">
        <Field name="body" record={post} />
        <footer className="blog-post-foot">
          {Array.isArray(post.tags) && post.tags.length > 0 && <Field name="tags" record={post} />}
          <button type="button" className="bl-btn" onClick={onBack}>
            <Icon name="left" size={18} /> Back to all posts
          </button>
        </footer>
      </div>
    </article>
  );
}
