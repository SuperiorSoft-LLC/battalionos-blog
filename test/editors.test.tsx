// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
// The editor plugin contract (BLOG-EDITOR-1, owner addition): which plugin opens which format, the Markdown plugin's
// convert step, and swapping editors in the app through the Blog's setting keeps a post's content both ways.
import { createBos, localTransport } from "@battalionos/app-api";
import { createHeadlessEditor } from "@lexical/headless";
import { $convertFromMarkdownString } from "@lexical/markdown";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { makeStores } from "../src/blog";
import { canOpen, normalizeRichText, type RichTextValue } from "../src/ext/richtext/contract";
import { RICH_NODES, RICH_TRANSFORMERS } from "../src/ext/richtext/nodes";
import { lexicalEditor } from "../src/ext/richtext/plugins/lexical";
import { markdownEditor } from "../src/ext/richtext/plugins/markdown";
import { richToHtml, richToMarkdown, type RichNode, type RichValue } from "../src/ext/richtext/value";
import { EDITOR_SETTING } from "../src/Settings";
import { waitForEditor, writeBody } from "./richtext-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function lexical(md: string): RichValue {
  const ed = createHeadlessEditor({ namespace: "t", nodes: RICH_NODES, onError: (e) => { throw e; } });
  ed.update(() => $convertFromMarkdownString(md, RICH_TRANSFORMERS), { discrete: true });
  return { root: ed.getEditorState().toJSON().root as unknown as RichNode };
}
const SOURCE = "## Swap heading\n\nSome **bold** and *italic* and `code`.\n\n- one\n- two\n\n1. first\n2. second\n\n> quoted\n\nA [link](https://example.com/a) and ![pic](https://img.example/p.png)\n\n***";

describe("the contract", () => {
  it("says which plugin opens which format", () => {
    expect(canOpen(lexicalEditor, "lexical")).toBe("native");
    expect(canOpen(lexicalEditor, "markdown")).toBe("convert");
    expect(canOpen(markdownEditor, "markdown")).toBe("native");
    expect(canOpen(markdownEditor, "lexical")).toBe("convert");
    expect(canOpen(markdownEditor, undefined)).toBe("native");
    expect(canOpen(markdownEditor, "html")).toBe("no");
    expect(normalizeRichText("  ")).toBeUndefined();
    expect(normalizeRichText(42)).toBeUndefined();
  });
  it("Lexical to Markdown and back keeps the content", () => {
    const first = lexical(SOURCE);
    const md = richToMarkdown(first);
    expect(md).toContain("## Swap heading");
    expect(md).toContain("**bold**");
    expect(md).toContain("- one");
    expect(md).toContain("1. first");
    expect(md).toContain("> quoted");
    expect(md).toContain("[link](https://example.com/a)");
    expect(md).toContain("![pic](https://img.example/p.png)");
    expect(richToHtml(lexical(md))).toBe(richToHtml(first)); // the same document after the round trip
  });
});

describe("the Markdown plugin", () => {
  it("opens Markdown in place, and a rich-text value only behind a convert step that keeps the original", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const seen: RichTextValue[] = [];
    const h1 = await markdownEditor.mount(host, { id: "m1", value: { editor: "markdown", format: "markdown", body: "# hi" }, onChange: (v) => seen.push(v), theme: "light" });
    const box = host.querySelector("textarea")!;
    expect(box.value).toBe("# hi");
    box.value = "# hi there";
    box.dispatchEvent(new Event("input"));
    expect(seen.at(-1)).toEqual({ editor: "markdown", format: "markdown", body: "# hi there" });
    h1.destroy();
    expect(host.children.length).toBe(0);

    seen.length = 0;
    const rich = lexical(SOURCE);
    const h2 = await markdownEditor.mount(host, { id: "m2", value: { editor: "lexical", format: "lexical", body: rich }, onChange: (v) => seen.push(v), theme: "light" });
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.querySelector('[aria-label="Convert to Markdown"]')?.textContent).toContain("Rich text (Lexical JSON)");
    expect(seen).toEqual([]); // nothing changes until asked
    expect(h2.getValue()?.format).toBe("lexical");
    (host.querySelector(".bl-md-convert-btn") as HTMLButtonElement).click();
    expect(host.querySelector("textarea")!.value).toBe(richToMarkdown(rich));
    expect(seen.at(-1)).toEqual({ editor: "markdown", format: "markdown", body: richToMarkdown(rich), original: { format: "lexical", body: rich } });
    h2.destroy();
    host.remove();
  });
});

describe("swapping editors in the app", () => {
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
  const stored = async (b: ReturnType<typeof createBos>) =>
    (await makeStores((c, a) => b.call(c, a), undefined, () => undefined).posts.list()).records.find((r) => r.title === "Swap post")!.body as RichTextValue;
  const pickEditor = async (name: string) => {
    await act(async () => button("Settings")!.click());
    const radio = [...host.querySelectorAll<HTMLInputElement>('input[name="post-editor"]')].find((r) => r.closest("label")!.textContent!.startsWith(name))!;
    await act(async () => radio.click());
    await settle();
  };
  const editSwapPost = async () => {
    await act(async () => button("Manage posts")!.click());
    await settle();
    const row = [...host.querySelectorAll("tr[data-record]")].find((r) => r.textContent!.includes("Swap post")) as HTMLElement;
    await act(async () => row.click());
    await act(async () => button("Edit")!.click());
    await settle();
  };
  const save = async () => {
    await act(async () => (dialog().querySelector("form") as HTMLFormElement).requestSubmit());
    await settle();
  };
  const rendered = async () => {
    await act(async () => button("Read")!.click());
    await settle();
    const card = [...host.querySelectorAll(".blog-card-title a")].find((a) => a.textContent === "Swap post") as HTMLAnchorElement;
    await act(async () => card.click());
    const body = host.querySelector(".blog-post .bcrud-markdown")!;
    return {
      h2: body.querySelector("h2")?.textContent,
      items: [...body.querySelectorAll("li")].map((l) => l.textContent),
      link: body.querySelector("a")?.getAttribute("href"),
      img: body.querySelector("img")?.getAttribute("src"),
      text: body.textContent!.replace(/\s+/g, " ").trim(),
    };
  };

  it("Lexical -> Markdown -> Lexical keeps a post's content, and the setting is kept in the OS store", async () => {
    const b = createBos(localTransport({}), "local");
    await act(async () => root.render(<App bos={b} />));
    await settle();

    // 1. Written in the default editor (Lexical).
    await act(async () => button("Manage posts")!.click());
    await settle();
    await act(async () => button("New post")!.click());
    await waitForEditor(dialog);
    const form = dialog().querySelector("form.bcrud-create") as HTMLFormElement;
    const title = form.querySelector('[name="title"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Swap post");
      title.dispatchEvent(new Event("input", { bubbles: true }));
      writeBody(form, SOURCE);
      const status = form.querySelector('[name="status"]') as HTMLSelectElement;
      status.value = "published";
      status.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await save();
    expect((await stored(b)).editor).toBe("lexical");
    const before = await rendered();
    expect(before.h2).toBe("Swap heading");
    expect(before.items).toEqual(["one", "two", "first", "second"]);

    // 2. Swap to Markdown: the post opens behind the convert step, converts, and is edited as Markdown.
    await pickEditor("Markdown");
    expect(await b.store.get(EDITOR_SETTING)).toBe("markdown");
    await editSwapPost();
    expect(dialog().querySelector('[data-editor="markdown"]')).not.toBeNull();
    expect(dialog().querySelector("[contenteditable]")).toBeNull();
    await act(async () => (dialog().querySelector(".bl-md-convert-btn") as HTMLButtonElement).click());
    const box = dialog().querySelector("textarea.bl-md-input") as HTMLTextAreaElement;
    expect(box.value).toContain("## Swap heading");
    expect(box.value).toContain("![pic](https://img.example/p.png)");
    await act(async () => {
      box.value += "\n\nAdded in Markdown.";
      box.dispatchEvent(new Event("input"));
    });
    await save();
    const asMd = await stored(b);
    expect([asMd.editor, asMd.format, asMd.original?.format]).toEqual(["markdown", "markdown", "lexical"]);
    const middle = await rendered();
    expect(middle).toEqual({ ...before, text: `${before.text} Added in Markdown.` });

    // The setting survives a reload of the app (same OS store).
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<App bos={b} />));
    await settle();
    await act(async () => button("Settings")!.click());
    expect(host.querySelector<HTMLInputElement>('input[name="post-editor"]:checked')?.value).toBe("markdown");

    // 3. Back to Lexical: the Markdown opens converted, saves as Lexical JSON, and renders the same.
    await pickEditor("Rich text");
    await editSwapPost();
    await waitForEditor(dialog);
    const ce = dialog().querySelector('[contenteditable="true"]')!;
    expect(ce.querySelector("h2")?.textContent).toBe("Swap heading");
    expect(ce.querySelector("img")?.getAttribute("src")).toBe("https://img.example/p.png");
    await save();
    const back = await stored(b);
    expect([back.editor, back.format, back.original?.format]).toEqual(["lexical", "lexical", "markdown"]);
    expect(await rendered()).toEqual(middle);
  });
});
