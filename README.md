# battalion-blog (prototype)

A throwaway blog prototype on `@battalion/crud` as it is (vendored unchanged in `vendor/crud`). Posts and authors,
a public reader, a posts admin, an authors admin, and four roles (admin, editor, author, viewer; pick one with
"Acting as"). What the SDK lacks is built as generic modules in `src/ext/`; see GAPS.md.

    pnpm install
    pnpm test && pnpm typecheck
    pnpm dev        # a browser, on the SDK's local backend
    pnpm build      # dist-app/ (app.json + ui/): install it into BattalionOS like any app
