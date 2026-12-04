// SPDX-License-Identifier: Apache-2.0
// Blog: two collections (posts, authors) on @battalion/crud. The person is picked from the authors collection ("Acting
// as"); their role becomes a `can` policy that the SDK applies to the stores and the views. Four pages: the public
// reader (published posts only), the posts admin, and for admins the authors admin and the settings (the post editor).
import { SlugInput, HiddenInput } from "./ext/slug";
import { CollectionProvider, RelationSourceProvider, storesRelationSource, type CrudRecord } from "@battalion/crud";
import type { Bos } from "@battalionos/app-api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AuthorsAdmin, PostsAdmin } from "./Admin";
import { authors, authorsCan, keepDefinitions, makeStores, posts, postsCan, roleOf, seedIfEmpty } from "./blog";
import { Reader } from "./Reader";
import { guardStore, PolicyProvider } from "./ext/access";
import { EXT_KINDS } from "./ext/kinds";
import { DEFAULT_EDITOR_PLUGINS, RichTextEditorsProvider } from "./ext/richtext/registry";
import { EDITOR_SETTING, Settings } from "./Settings";
import { makeSync } from "./sync";
import { osOffers, type OsOffers } from "./ext/sync";
import { startAutoSync, type AutoResult } from "./autoSync";
import { SyncPage } from "./SyncPage";
import { SyncSettings } from "./SyncSettings";
import { Avatar, Mark } from "./ui";

type Page = "read" | "posts" | "authors" | "sync" | "settings";
const ADMIN_PAGES: readonly Page[] = ["authors", "sync", "settings"];

const SLUG_INPUTS = { slug: SlugInput, slugLocked: HiddenInput };

export function App({ bos }: { bos: Bos | undefined }) {
  const userRef = useRef<CrudRecord | undefined>(undefined);
  const stores = useMemo(
    () => makeStores(bos ? (c, a) => bos.call(c, a) : undefined, bos ? (fn) => bos.onEvent(fn) : undefined, () => userRef.current),
    [bos],
  );
  // BLOG-SYNC-2: what this OS gives the page (keystore, OS fetch, schedule); none outside BattalionOS or on an older one.
  const [offers, setOffers] = useState<OsOffers>();
  useEffect(() => {
    let live = true;
    void osOffers(bos).then((o) => live && setOffers(o));
    return () => {
      live = false;
    };
  }, [bos]);
  // BLOG-SYNC-1: the sync works on the posts as stored (no save rules), its bookkeeping in the per-app store.
  const sync = useMemo(() => makeSync(bos, stores.postsBase, offers), [bos, stores, offers]);
  // A pull changes posts behind the views: a new key makes the posts pages read them again.
  const [postsVersion, setPostsVersion] = useState(0);
  // BLOG-SYNC-2: the automatic sync on the OS's scheduled wake (and when the network changes).
  const [lastAuto, setLastAuto] = useState<AutoResult>();
  useEffect(
    () =>
      bos && offers?.schedule
        ? startAutoSync(bos, sync, (r) => {
            setLastAuto(r);
            if (r.pulled) setPostsVersion((v) => v + 1);
          })
        : undefined,
    [bos, sync, offers],
  );
  const [people, setPeople] = useState<CrudRecord[]>();
  const [failed, setFailed] = useState<string>();
  const [userId, setUserId] = useState<string>();
  const [page, setPage] = useState<Page>("read");
  // The post editor (a setting in the OS's per-app store); the first plugin until the store answers.
  const [editor, setEditor] = useState<string>(DEFAULT_EDITOR_PLUGINS[0]!.id);
  const [savingEditor, setSavingEditor] = useState(false);
  useEffect(() => {
    let live = true;
    bos?.store
      .get<string>(EDITOR_SETTING)
      .then((v) => live && typeof v === "string" && DEFAULT_EDITOR_PLUGINS.some((p) => p.id === v) && setEditor(v))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [bos]);
  const chooseEditor = (id: string) => {
    setEditor(id);
    if (!bos) return;
    setSavingEditor(true);
    bos.store.set(EDITOR_SETTING, id).catch((e: Error) => setFailed(`The setting was not saved: ${e.message}`)).finally(() => setSavingEditor(false));
  };
  const chooseForField = useCallback(() => editor, [editor]);

  useEffect(() => {
    let live = true;
    (async () => {
      if (bos) await keepDefinitions((c, a) => bos.call(c, a));
      await seedIfEmpty(stores);
      const list = (await stores.authors.list()).records;
      if (!live) return;
      setPeople(list);
      setUserId((id) => id ?? list.find((p) => p.role === "admin")?.id ?? list[0]?.id);
    })().catch((e: Error) => live && setFailed(e.message));
    return () => {
      live = false;
    };
  }, [bos, stores]);

  const user = people?.find((p) => p.id === userId);
  userRef.current = user;
  const role = roleOf(user);
  // The policies follow who the person is (id and role), not the record object: a re-read of the authors hands back new
  // objects, and a new policy would make new guarded stores, a reload, a re-read, and so on forever (BLOG-3).
  const userKey = user ? `${user.id}|${String(user.role)}` : "";
  const canPosts = useMemo(() => postsCan(userRef.current), [userKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const canAuthors = useMemo(() => authorsCan(userRef.current), [userKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const postsStore = useMemo(() => guardStore(stores.posts, canPosts), [stores, canPosts]);
  const authorsStore = useMemo(() => guardStore(stores.authors, canAuthors), [stores, canAuthors]);
  const relations = useMemo(() => storesRelationSource({ authors: { collection: authors, store: stores.authors } }), [stores]);
  const shown: Page = ADMIN_PAGES.includes(page) && role !== "admin" ? "read" : page;

  return (
    <div className="blog" data-role={role}>
      <header className="blog-top">
        <div className="blog-brand">
          <Mark />
          <h1>Blog</h1>
        </div>
        <nav className="blog-tabs" aria-label="Pages">
          <Tab on={shown === "read"} onClick={() => setPage("read")}>Read</Tab>
          <Tab on={shown === "posts"} onClick={() => setPage("posts")}>Manage posts</Tab>
          {role === "admin" && <Tab on={shown === "authors"} onClick={() => setPage("authors")}>Authors</Tab>}
          {role === "admin" && <Tab on={shown === "sync"} onClick={() => setPage("sync")}>Sync</Tab>}
          {role === "admin" && <Tab on={shown === "settings"} onClick={() => setPage("settings")}>Settings</Tab>}
        </nav>
        <label className="blog-as">
          <span className="blog-as-label">Acting as</span>
          <span className="blog-as-field">
            <Avatar name={user ? String(user.name) : undefined} size="sm" />
            <select className="bcrud-input bl-select" value={userId ?? ""} onChange={(e) => setUserId(e.target.value)} disabled={!people?.length} aria-label="Acting as">
              {people?.map((p) => (
                <option key={p.id} value={p.id}>
                  {String(p.name)} ({String(p.role)})
                </option>
              ))}
            </select>
          </span>
        </label>
      </header>
      <main className="blog-main">
      {failed && <p className="bcrud-banner" role="alert">{failed}</p>}
      {!people && !failed && <div className="blog-state" role="status"><span className="blog-spinner" aria-hidden="true" />Loading…</div>}
      {people && (
        <RelationSourceProvider source={relations}>
          {shown === "settings" ? (
            <Settings plugins={DEFAULT_EDITOR_PLUGINS} editor={editor} onEditor={chooseEditor} saving={savingEditor}>
              <SyncSettings settings={sync.settings} secrets={sync.secrets} fetchImpl={sync.fetch} forgetOrigin={offers?.net && bos ? (url) => bos.net.forgetOrigin(url) : undefined} />
            </Settings>
          ) : shown === "sync" ? (
            <SyncPage bos={bos} sync={sync} lastAuto={lastAuto} onPostsChanged={() => setPostsVersion((v) => v + 1)}
              nameOf={(id) => { const p = people.find((x) => x.id === id); return p ? String(p.name) : undefined; }} />
          ) : shown === "authors" ? (
            <PolicyProvider can={canAuthors}>
            <CollectionProvider collection={authors} store={authorsStore}>
              <AuthorsAdmin onChanged={() => void stores.authors.list().then((r) => setPeople((old) => (sameRecords(old, r.records) ? old : r.records)))} />
            </CollectionProvider>
            </PolicyProvider>
          ) : (
            <PolicyProvider can={canPosts}>
            <RichTextEditorsProvider plugins={DEFAULT_EDITOR_PLUGINS} choose={chooseForField}>
            <CollectionProvider key={postsVersion} collection={posts} store={postsStore} kinds={EXT_KINDS} inputs={SLUG_INPUTS}>
              {shown === "read" ? <Reader /> : <PostsAdmin role={role} />}
            </CollectionProvider>
            </RichTextEditorsProvider>
            </PolicyProvider>
          )}
        </RelationSourceProvider>
      )}
      </main>
    </div>
  );
}

/** Same records with the same values: keeps the old array so an unchanged re-read renders nothing. */
function sameRecords(a: CrudRecord[] | undefined, b: CrudRecord[]): boolean {
  return !!a && a.length === b.length && a.every((r, i) => JSON.stringify(r) === JSON.stringify(b[i]));
}

function Tab({ on, onClick, children }: { on: boolean; onClick(): void; children: string }) {
  return (
    <button type="button" className={on ? "blog-tab blog-tab-on" : "blog-tab"} aria-current={on ? "page" : undefined} onClick={onClick}>
      {children}
    </button>
  );
}
