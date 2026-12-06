// SPDX-License-Identifier: Apache-2.0
// The blog's own rules, kept out of @battalion/crud: its two definitions, who may do what (a `Can` per person), what a
// save fills in (author, publishedAt), and the sample data a fresh install starts with. Everything else is the SDK.
import {
  BUILTIN_KINDS, checksOf, fsStore, memoryStore, parseCollection, rulesOf, writeDefinitionIfMissing,
  type Collection, type CrudRecord, type OsCall, type OsEvents, type RecordStore, type Values,
} from "@battalion/crud";
import { type Can } from "./ext/access";
import { EXT_KINDS } from "./ext/kinds";
import { withRules } from "./ext/rules";
import authorsDef from "../authors.collection.json";
import postsDef from "../posts.collection.json";

/** The kinds the blog uses: the built-in ones plus the ext kinds (markdown, tags, url). */
export const kinds = { ...BUILTIN_KINDS, ...EXT_KINDS };
const checks = checksOf(kinds);

function load(doc: unknown): Collection {
  const r = parseCollection(doc, Object.keys(kinds), rulesOf(kinds));
  if (!r.ok) throw new Error("bad bundled definition: " + r.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  return r.value;
}
export const posts = load(postsDef);
export const authors = load(authorsDef);

export type Role = "admin" | "editor" | "author" | "viewer";
export const ROLES: readonly Role[] = ["admin", "editor", "author", "viewer"];
export const roleOf = (user: CrudRecord | undefined): Role => (ROLES.includes(user?.role as Role) ? (user!.role as Role) : "viewer");

/**
 * Who may do what with posts. admin and editor: everything. author: reads published posts and their own drafts, creates
 * posts as themselves, edits and deletes only their own. viewer (and nobody): reads published posts only.
 */
export function postsCan(user: CrudRecord | undefined): Can {
  const role = roleOf(user);
  const me = user?.id;
  return (action, r, v) => {
    if (role === "admin" || role === "editor") return true;
    if (action === "read") return r?.status === "published" || (role === "author" && r?.author === me);
    if (role !== "author") return false;
    // A create may leave the author empty (the save fills in the person); it may not name someone else.
    const asMe = !v || v.author === undefined || v.author === "" || v.author === me;
    if (action === "create") return asMe;
    return r?.author === me && asMe;
  };
}

/** Authors: everyone may read the list (bylines); only an admin changes it. */
export function authorsCan(user: CrudRecord | undefined): Can {
  const admin = roleOf(user) === "admin";
  return (action) => action === "read" || admin;
}

const today = (now = new Date()) => now.toISOString().slice(0, 10);

/** A post save: the author defaults to the person; publishing a post the first time stamps the day. */
export function postsBeforeWrite(currentUser: () => CrudRecord | undefined, now?: () => Date): (values: Values, current: CrudRecord | undefined) => Values {
  return (v) => {
    const out = { ...v };
    const user = currentUser();
    if ((out.author === undefined || out.author === "") && user) out.author = user.id;
    if (out.status === "published" && !out.publishedAt) out.publishedAt = today(now?.());
    return out;
  };
}

export interface Stores {
  posts: RecordStore;
  authors: RecordStore;
  /** The posts without the blog's save rules (BLOG-SYNC-1): the sync writes a pulled post as the server has it. */
  postsBase: RecordStore;
}

/** The two stores: the OS files (shared `Collections/<slug>`) when there is an OS, else memory. `currentUser` is read
 *  at each save, so the stores stay the same objects when the person changes. */
export function makeStores(os: OsCall | undefined, onEvent: OsEvents | undefined, currentUser: () => CrudRecord | undefined): Stores {
  const beforeWrite = postsBeforeWrite(currentUser);
  const base = os
    ? { posts: fsStore(os, posts, { checks, onEvent }), authors: fsStore(os, authors, { checks, onEvent }) }
    : { posts: memoryStore(posts, { checks }), authors: memoryStore(authors, { checks }) };
  return { posts: withRules(base.posts, posts, { beforeWrite }), authors: withRules(base.authors, authors), postsBase: base.posts };
}

/** Keep each definition beside its records (any app or agent can then open the collection). Best effort. */
export async function keepDefinitions(os: OsCall): Promise<void> {
  for (const c of [posts, authors]) await writeDefinitionIfMissing(os, c).catch(() => false);
}

const SAMPLE_BODY = `## Why a blog on the CRUD SDK

This post is **Markdown**, kept as plain text and drawn by the SDK's *markdown* kind.

- posts and authors are two collections
- roles come from the authors collection
- the reader only lists published posts

> Nothing here is blog code inside the SDK.

See [the design](https://example.com/design) for more.`;

/** A fresh install: four people (one per role) and a few posts, written through the unguarded stores. */
export async function seedIfEmpty(s: Stores): Promise<boolean> {
  if ((await s.authors.list()).records.length > 0) return false;
  const people: Record<Role, CrudRecord> = {} as Record<Role, CrudRecord>;
  for (const [role, name] of [["admin", "Ada Admin"], ["editor", "Eli Editor"], ["author", "Ana Author"], ["viewer", "Vic Viewer"]] as const)
    people[role] = await s.authors.create({ name, role, email: `${role}@blog.example` });
  const post = (title: string, author: CrudRecord, status: string, extra: Record<string, unknown> = {}) =>
    s.posts.create({ title, author: author.id, status, body: SAMPLE_BODY, ...extra });
  await post("Hello, world", people.admin, "published", { excerpt: "The first post of the blog.", tags: "news, meta", publishedAt: "2026-11-20" });
  await post("Editing on BattalionOS", people.editor, "published", { excerpt: "How the editor works.", tags: "howto", publishedAt: "2026-11-24" });
  await post("Notes from the author", people.author, "published", { excerpt: "A published post by the author.", tags: "notes", publishedAt: "2026-11-27" });
  await post("Author's unfinished draft", people.author, "draft", { excerpt: "Only the author and editors see this." });
  await post("Editor's draft roadmap", people.editor, "draft", { excerpt: "Not visible to the author or viewers." });
  for (let i = 1; i <= 4; i++)
    await post(`Weekly log ${i}`, people.editor, "published", { excerpt: `Week ${i} in short.`, tags: "log", publishedAt: `2026-11-0${i}` });
  return true;
}
