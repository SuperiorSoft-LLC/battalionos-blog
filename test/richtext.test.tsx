// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
// BLOG-EDITOR-1: the rich-text body. The safe HTML from the editor JSON, the Markdown import, the save/load round trip,
// the field check, and in the app: an existing Markdown post converted on open (its Markdown kept), saved and rendered;
// a new post written in the editor with a heading, a list, a link and an image.
import { createBos, localTransport } from "@battalionos/app-api";
import { createHeadlessEditor } from "@lexical/headless";
import { $convertFromMarkdownString, $convertToMarkdownString } from "@lexical/markdown";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { makeStores } from "../src/blog";
import { RICH_NODES, RICH_TRANSFORMERS } from "../src/ext/richtext/nodes";
import { richtextCheck } from "../src/ext/richtext/kind";
import type { RichTextValue } from "../src/ext/richtext/contract";
import { isRichValue, richIsEmpty, richText, richToHtml, type RichNode, type RichValue } from "../src/ext/richtext/value";
import { waitForEditor, writeBody } from "./richtext-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const headless = () => createHeadlessEditor({ namespace: "t", nodes: RICH_NODES, onError: (e) => { throw e; } });
function fromMarkdown(md: string): RichValue {
  const ed = headless();
  ed.update(() => $convertFromMarkdownString(md, RICH_TRANSFORMERS), { discrete: true });
  return { root: ed.getEditorState().toJSON().root as unknown as RichNode };
}
const t = (text: string, format = 0): RichNode => ({ type: "text", text, format, detail: 0, mode: "normal", style: "", version: 1 });
const el = (type: string, children: RichNode[], extra: Record<string, unknown> = {}): RichNode => ({ type, children, direction: null, format: "", indent: 0, version: 1, ...extra });
const doc = (...children: RichNode[]): RichValue => ({ root: el("root", children) });

const MD = `## A heading

Some **bold**, *italic*, ~~gone~~ and \`code\`.

- one
- two

1. first
2. second

> a quote

See [the site](https://example.com) and ![a cat](https://example.com/cat.png).

***

\`\`\`
let x = 1 < 2;
\`\`\``;

describe("rich-text value", () => {
  it("renders the JSON to safe HTML: text escaped, bad addresses dropped, links rel=noopener", () => {
    const html = richToHtml(doc(
      el("paragraph", [t("<script>alert(1)</script>"), t("b", 1), t("i", 2), t("u", 8), t("s", 4), t("c", 16)]),
      el("paragraph", [el("link", [t("bad")], { url: "javascript:alert(1)" }), el("link", [t("ok")], { url: "https://x.test/?a=1&b=\"2\"" })]),
      el("paragraph", [{ type: "image", src: "data:text/html,<b>", alt: "evil", version: 1 }, { type: "image", src: "/a.png", alt: 'q"x', version: 1 }]),
      el("heading", [t("H")], { tag: "h9 onclick=x" }),
      el("mystery", [t("kept text")], { html: "<iframe>" }),
    ));
    expect(html).not.toMatch(/<script|javascript:|data:|<iframe|onclick/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("<strong>b</strong><em>i</em><u>u</u><s>s</s><code>c</code>");
    expect(html).toContain('<a href="https://x.test/?a=1&amp;b=&quot;2&quot;" rel="noopener noreferrer">ok</a>');
    expect(html).toContain("bad"); // the text stays, the link goes
    expect(html).toContain('<img src="/a.png" alt="q&quot;x" loading="lazy">');
    expect(html).toContain("<h2>H</h2>");
    expect(html).toContain("kept text");
  });
  it("imports Markdown: heading, formats, lists, quote, link, image, rule and code block", () => {
    const v = fromMarkdown(MD);
    const html = richToHtml(v);
    expect(html).toContain("<h2>A heading</h2>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain("<s>gone</s>");
    expect(html).toContain("<code>code</code>");
    expect(html).toMatch(/<ul><li>one<\/li><li>two<\/li><\/ul>/);
    expect(html).toMatch(/<ol><li>first<\/li><li>second<\/li><\/ol>/);
    expect(html).toContain("<blockquote>a quote</blockquote>");
    expect(html).toContain('<a href="https://example.com" rel="noopener noreferrer">the site</a>');
    expect(html).toContain('<img src="https://example.com/cat.png" alt="a cat" loading="lazy">');
    expect(html).toContain("<hr>");
    expect(html).toContain("<pre><code>let x = 1 &lt; 2;</code></pre>");
    expect(richText(v)).toContain("A heading");
  });
  it("round-trips: saved JSON loads back to the same document (and the same Markdown)", () => {
    const v = fromMarkdown(MD);
    const stored = JSON.parse(JSON.stringify(v)) as RichValue; // as the file store writes and reads it
    const ed = headless();
    ed.setEditorState(ed.parseEditorState(JSON.stringify({ root: stored.root })));
    const back = ed.getEditorState().toJSON().root;
    expect(back).toEqual(v.root);
    const md = ed.getEditorState().read(() => $convertToMarkdownString(RICH_TRANSFORMERS));
    expect(md).toContain("## A heading");
    expect(md).toContain("[the site](https://example.com)");
    expect(md).toContain("![a cat](https://example.com/cat.png)");
  });
  it("the field check: an empty editor is missing, Markdown and JSON are kept, anything else is refused", () => {
    const def = { name: "body", type: "richtext", label: "Body" } as never;
    const env = (body: unknown, format = "lexical", editor = format) => ({ editor, format, body });
    expect(richtextCheck.check(def, env(doc(el("paragraph", []))))).toEqual({});
    expect(richtextCheck.check(def, doc(el("paragraph", [])))).toEqual({}); // a bare 0.3.0 state too
    expect(richIsEmpty(doc(el("paragraph", [t("  ")])))).toBe(true);
    expect(richIsEmpty(doc(el("paragraph", [{ type: "image", src: "/a.png", alt: "", version: 1 }])))).toBe(false);
    // An older Markdown string and a 0.3.0 bare state become envelopes; the 0.3.0 Markdown source stays as `original`.
    expect(richtextCheck.check(def, "  # hi ")).toEqual({ value: { editor: "markdown", format: "markdown", body: "# hi" } });
    const old = { ...fromMarkdown("x"), markdown: "x" };
    expect(richtextCheck.check(def, old)).toEqual({ value: { editor: "lexical", format: "lexical", body: { root: old.root }, original: { format: "markdown", body: "x" } } });
    expect(richtextCheck.check(def, env("  ", "markdown"))).toEqual({});
    expect(richtextCheck.check(def, env("{}", "lexical")).error).toMatch(/rich text/); // the body must be its format's
    expect(richtextCheck.check(def, env("x", "html")).error).toMatch(/rich text/); // an unknown format
    const v = fromMarkdown("hello");
    expect(richtextCheck.check(def, env(v))).toEqual({ value: env(v) });
    expect(richtextCheck.check(def, { root: { type: "nope" } }).error).toMatch(/rich text/);
    expect(richtextCheck.check(def, 5).error).toMatch(/rich text/);
  });
});

describe("the rich-text body in the app", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  async function settle() {
    for (let i = 0; i < 10; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  }
  const button = (text: string, scope: ParentNode = host) => [...scope.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
  const dialog = () => host.querySelector('[role="dialog"]') as HTMLElement;
  const stored = async (b: ReturnType<typeof createBos>, title: string) =>
    (await makeStores((c, a) => b.call(c, a), undefined, () => undefined).posts.list()).records.find((r) => r.title === title)!;

  it("converts an existing Markdown post on open, keeps its Markdown, saves the JSON and renders it", async () => {
    const b = createBos(localTransport({}), "local");
    await act(async () => root.render(<App bos={b} />));
    await settle();
    const before = await stored(b, "Hello, world");
    expect((before.body as RichTextValue).format).toBe("markdown"); // a seeded post is a Markdown post
    await act(async () => button("Manage posts")!.click());
    await settle();
    const filter = host.querySelector('select[aria-label="Filter by status"]') as HTMLSelectElement;
    await act(async () => {
      filter.value = "published"; // 7 rows: all on the table's first page
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const row = [...host.querySelectorAll("tr[data-record]")].find((r) => r.textContent!.includes("Hello, world")) as HTMLElement;
    await act(async () => row.click());
    await act(async () => button("Edit")!.click());
    await waitForEditor(dialog);
    await settle();
    // Converted on open: the editor shows real blocks, not Markdown marks.
    const ce = dialog().querySelector("[contenteditable]")!;
    expect(ce.querySelector("h2")?.textContent).toBe("Why a blog on the CRUD SDK");
    expect(ce.querySelectorAll("ul li").length).toBe(3);
    expect(ce.querySelector("a")?.getAttribute("href")).toBe("https://example.com/design");
    expect(ce.textContent).not.toContain("**");
    // The toolbar is there, with its shortcuts in the titles.
    expect(dialog().querySelector('[role="toolbar"] [aria-label="Bold"]')?.getAttribute("title")).toMatch(/B\)$/);
    await act(async () => (dialog().querySelector("form.bcrud-edit") as HTMLFormElement).requestSubmit());
    await settle();
    const after = await stored(b, "Hello, world");
    const saved = after.body as RichTextValue;
    expect([saved.editor, saved.format]).toEqual(["lexical", "lexical"]);
    expect(saved.original).toEqual({ format: "markdown", body: (before.body as RichTextValue).body }); // nothing lost
    expect(richToHtml(saved.body as RichValue)).toContain("<h2>Why a blog on the CRUD SDK</h2>");
    // The reader renders the saved JSON.
    await act(async () => button("Read")!.click());
    await settle();
    const card = [...host.querySelectorAll(".blog-card-title a")].find((a) => a.textContent === "Hello, world") as HTMLAnchorElement;
    await act(async () => card.click());
    const body = host.querySelector(".blog-post .bcrud-markdown")!;
    expect(body.querySelector("h2")?.textContent).toBe("Why a blog on the CRUD SDK");
    expect(body.querySelector("a")?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("writes a new post with a heading, a list, a link and an image; the saved post renders them", async () => {
    const b = createBos(localTransport({}), "local");
    await act(async () => root.render(<App bos={b} />));
    await settle();
    await act(async () => button("Manage posts")!.click());
    await settle();
    await act(async () => button("New post")!.click());
    await waitForEditor(dialog);
    const form = dialog().querySelector("form.bcrud-create") as HTMLFormElement;
    const title = form.querySelector('[name="title"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Rich post");
      title.dispatchEvent(new Event("input", { bubbles: true }));
      writeBody(form, "## Rich heading\n\n- alpha\n- beta\n\nGo to [docs](https://docs.example) ![pic](https://img.example/p.png)");
      const status = form.querySelector('[name="status"]') as HTMLSelectElement;
      status.value = "published";
      status.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => form.requestSubmit());
    await settle();
    const rec = await stored(b, "Rich post");
    const val = rec.body as RichTextValue;
    expect([val.editor, val.format]).toEqual(["lexical", "lexical"]);
    expect(isRichValue(val.body)).toBe(true);
    expect(val.original).toBeUndefined();
    await act(async () => button("Read")!.click());
    await settle();
    const card = [...host.querySelectorAll(".blog-card-title a")].find((a) => a.textContent === "Rich post") as HTMLAnchorElement;
    await act(async () => card.click());
    const body = host.querySelector(".blog-post .bcrud-markdown")!;
    expect(body.querySelector("h2")?.textContent).toBe("Rich heading");
    expect([...body.querySelectorAll("ul li")].map((l) => l.textContent)).toEqual(["alpha", "beta"]);
    expect(body.querySelector('a[href="https://docs.example"]')?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(body.querySelector("img")?.getAttribute("src")).toBe("https://img.example/p.png");
  });
});
