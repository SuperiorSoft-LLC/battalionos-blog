# What a blog needs that @battalion/crud does not have (BLOG-1 prototype)

This repo is a throwaway prototype: a blog built on `@battalion/crud` **as it is**. The SDK source is vendored unchanged
from BattalionOS `a29fe7c` (`vendor/crud`, hashes in `vendor/crud/VENDORED.md`). Every missing piece is built here as a
generic module in `src/ext/` (no blog words in those files) so it can move into the SDK later if the owner wants. The
blog's own rules (roles, what a save fills in, sample data) are in `src/blog.ts`.

| # | Gap | How the prototype covers it | SDK later? |
|---|---|---|---|
| 1 | **Access control**: hide create/edit/delete, filter reads; author edits own, editor all, viewer reads published | `src/ext/access.tsx`: a policy is one function `Can(action, record?, values?)`. `guardStore(store, can)` filters `list`/`get` and refuses writes with `StoreError` code `forbidden` before anything is written. `<PolicyProvider>` / `useCan()` let the views hide buttons and the create form. The blog's role rules are a `Can` in `src/blog.ts`. | **Yes, high value.** In the SDK it would be a `can` prop on `CollectionProvider` and the default views (`CreateView`, `ManageView`) would respect it; today an app using `ManageView` cannot hide its Edit/Delete per record, so the prototype draws its own admin panel. |
| 2 | **Unique slug** | `src/ext/rules.ts` `withRules(store, c)`: a field with `unique: true` (the SDK keeps unknown field options) is checked against a fresh list on create and update; a repeat is refused with code `invalid` and the field named, so the SDK's forms show it on the field. | **Yes.** Belongs in the stores; an indexed store could make it atomic. |
| 3 | **Slug from the title** | `withRules`: a field with `slugFrom: "title"` that is empty is filled with `slugify(title)`. | **Yes**, as a text option. |
| 4 | **Markdown body, rendered** | `src/ext/kinds.tsx` `markdownKind` registered through the SDK's own `kinds` extension point; `src/ext/markdown.ts` renders a safe subset (everything escaped first; links/images only http(s), mailto, relative). No dependency. Since 0.3.0 the post body is `richtext` (#9); this kind still draws older Markdown values. | **Yes**, as a built-in kind. |
| 5 | **Tags** | `tagsKind`: a JSON array of unique labels, typed as "a, b, c", options `maxItems`/`maxLength` checked through `rulesOf`. | **Yes**, as a built-in kind. |
| 6 | **Published-only list, filter by status** | `whereRecords(records, where)` feeds `useRecordList({records})` / `TableView list`. | **Yes**: a `where` on `queryRecords`/`useRecordList` keeps the SDK's live updates (passing `records` turns them off for that list). |
| 7 | **Publish date when published; author = the person** | `withRules(..., {beforeWrite})` changes values before the SDK's check; the rule itself is in `src/blog.ts`. | **Yes**, a `beforeWrite` store hook. |
| 8 | **Cover image** | `urlKind` (http/https address, `type="url"` input, shown as a link); Markdown `![alt](url)` for images in the body. | **Partly**: a url format/kind yes. Real upload (pick a file, store it beside the records) is **deferred**: it needs a decision on where media lives and its size limits. |
| 9 | **Rich text (WYSIWYG)** | `src/ext/richtext/` (BLOG-EDITOR-1, 0.3.0): a `richtext` kind registered like the others. The value is the Lexical editor state JSON (Payload stores the same); `value.ts` renders it to safe HTML by a node whitelist (text escaped, addresses filtered, links `rel="noopener noreferrer"`); `Editor.tsx` is the Lexical editor (toolbar, shortcuts, Markdown shortcuts), loaded as its own chunk. An older Markdown string stays valid and is converted on open, the Markdown kept on the value (`markdown`). | **Yes, as an optional kind**: Lexical is ~100 KB gzip, so a separate entry the app opts into, not the core bundle. |
| 10 | **Who is the user** | "Acting as" picks a person from the `authors` collection. | **No**: identity belongs to the OS / the future CMS service, which then hands the app a user for its `Can`. |
| 11 | **Sort, pagination** | Already in the SDK (`useRecordList`, `TableView`, `Pager`). | Already there. |
| 12 | **Using the prebuilt bundle from React code** | The prebuilt `dist/battalion-crud.js` (and `/_bos/sdk/crud/1/`) has React inside and exports none, so an app's own React components cannot use its providers or hooks; the prototype vendors the source instead. | **Yes, worth deciding**: export React from the bundle, or ship a build with React external, so a no-build or Vite app can extend the views. |

Tests: `test/ext.test.ts` (the ext modules over the vendored SDK) and `test/app.test.tsx` (the blog: seed, reader,
roles, create with slug/author/date, repeated slug refused).
