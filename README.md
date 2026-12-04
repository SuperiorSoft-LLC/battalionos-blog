# battalion-blog (prototype)

A throwaway blog prototype on `@battalion/crud` as it is (vendored unchanged in `vendor/crud`). Posts and authors,
a public reader, a posts admin, an authors admin, and four roles (admin, editor, author, viewer; pick one with
"Acting as"). What the SDK lacks is built as generic modules in `src/ext/`; see GAPS.md.

Look (0.2.0): plain CSS tokens (`--bl-*` in `src/styles.css`, light and dark; the OS theme through `followOsTheme`, the
browser's outside the OS), Inter, the small view pieces (avatar, cover tile, status chip, dialog) in `src/ui.tsx`.
Create, edit and the delete confirm open in a dialog; the SDK's views are skinned through their `--bcrud-*` variables.

Post body (0.3.0): a Lexical WYSIWYG editor (`src/ext/richtext/`), stored as the editor's JSON and rendered to safe
HTML; older Markdown posts are converted when opened, their Markdown kept on the value.
Editors are plugins (0.3.1, `src/ext/richtext/contract.ts`): Lexical is the default, a plain Markdown editor the
second; Settings (admin) picks one, kept in the OS's app store. Each post stores `{editor, format, body}`.

Sync (0.4.0, BLOG-SYNC-1): posts sync both ways with a StarbaseCMS collection (default `posts`), client side only. The
engine is generic (`src/ext/sync/`) and works against two interfaces, `LocalStore` and `RemoteCollection`; posts stay in
the Blog's own store as the safe copy, the sync's bookkeeping (uid, rev chain, bases, tombstones, conflicts) in the app's
store. Settings (admin) holds the server connections and the active one; the Sync page syncs, lists posts changed on both
sides with a side-by-side picker (keep local / keep server / keep both / manual merge), shows each post's revisions, and
exports or imports the local store. Design: `BattalionOS Files/Dev/proposals/blog-sync-1/DESIGN.md`.

    # the integration test against a local Starbase (test/starbase is its config dir: posts, posts2, people):
    STARBASE_TEST_URL=http://127.0.0.1:<port>/api STARBASE_TEST_USER=<email> STARBASE_TEST_PASSWORD=<pw> pnpm test
    # a plain browser against that Starbase (it sends no CORS headers): the dev server proxies it at /remote
    BLOG_DEV_REMOTE=http://127.0.0.1:<port> pnpm dev     # connection url http://127.0.0.1:5182/remote/api

    pnpm install
    pnpm test && pnpm typecheck
    pnpm dev        # a browser, on the SDK's local backend
    pnpm build      # dist-app/ (app.json + ui/): install it into BattalionOS like any app
