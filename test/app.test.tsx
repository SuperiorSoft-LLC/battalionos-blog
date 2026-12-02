// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
// The blog on the SDK's local backend: the seed, the reader (published only, pages, Markdown), the admin per role, and
// a create that fills slug, author and publishedAt.
import { createBos, localTransport } from "@battalionos/app-api";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { makeStores, postsBeforeWrite, postsCan, seedIfEmpty } from "../src/blog";
import { waitForEditor, writeBody } from "./richtext-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = "2026-11-29T09:00:00.000Z";
const person = (id: string, role: string) => ({ id, createdAt: at, updatedAt: at, name: id, role });
const post = (author: string, status: string) => ({ id: "p", createdAt: at, updatedAt: at, title: "t", author, status });

describe("postsCan", () => {
  it("gives each role its rights", () => {
    const [admin, editor, author, viewer] = ["admin", "editor", "author", "viewer"].map((r) => postsCan(person(r, r)));
    for (const c of [admin!, editor!]) expect(["create", "read", "update", "delete"].every((a) => c(a as "read", post("x", "draft")))).toBe(true);
    expect(author!("read", post("x", "draft"))).toBe(false);
    expect(author!("read", post("author", "draft"))).toBe(true);
    expect(author!("update", post("author", "draft"))).toBe(true);
    expect(author!("update", post("x", "published"))).toBe(false);
    expect(author!("update", post("author", "draft"), { author: "x" })).toBe(false);
    expect(author!("create", undefined, { author: "x" })).toBe(false);
    expect(author!("create")).toBe(true);
    expect(viewer!("read", post("x", "published"))).toBe(true);
    expect(viewer!("read", post("x", "draft"))).toBe(false);
    expect(viewer!("create")).toBe(false);
    expect(postsCan(undefined)("read", post("x", "draft"))).toBe(false);
  });
  it("beforeWrite fills the author and the publish day", () => {
    const w = postsBeforeWrite(() => person("me", "author"), () => new Date("2026-11-30T12:00:00Z"));
    expect(w({ status: "published" }, undefined)).toEqual({ status: "published", author: "me", publishedAt: "2026-11-30" });
    expect(w({ status: "draft", author: "x" }, undefined)).toEqual({ status: "draft", author: "x" });
  });
});

describe("the app", () => {
  let el: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    el = document.createElement("div");
    document.body.append(el);
    root = createRoot(el);
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
  });
  async function settle() {
    for (let i = 0; i < 10; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  }
  const bos = () => createBos(localTransport({}), "local");
  const titles = () => [...el.querySelectorAll(".blog-card-title")].map((t) => t.textContent);
  const button = (t: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === t) as HTMLButtonElement | undefined;
  const actAs = async (role: string) => {
    const sel = el.querySelector('select[aria-label="Acting as"]') as HTMLSelectElement;
    const opt = [...sel.options].find((o) => o.textContent!.includes(`(${role})`))!;
    await act(async () => {
      sel.value = opt.value;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
  };

  it("seeds once, reads published posts only, pages, and renders a post's Markdown", async () => {
    const b = bos();
    await act(async () => root.render(<App bos={b} />));
    await settle();
    expect(titles()).toEqual(["Notes from the author", "Editing on BattalionOS", "Hello, world", "Weekly log 4"]);
    expect(el.querySelector(".bcrud-pager")?.textContent).toContain("Page 1 of 2");
    await act(async () => button("Next")!.click());
    expect(titles()).toEqual(["Weekly log 3", "Weekly log 2", "Weekly log 1"]);
    expect(titles().join()).not.toMatch(/draft/i);
    await act(async () => (el.querySelector(".blog-card-title a") as HTMLAnchorElement).click());
    expect(el.querySelector(".blog-post .bcrud-markdown h2")?.textContent).toBe("Why a blog on the CRUD SDK");
    expect(el.querySelector(".blog-byline")?.textContent).toContain("Editor"); // the relation shows the author's name
    // A second start on the same files does not seed again.
    expect(await seedIfEmpty(makeStores((c, a) => b.call(c, a), undefined, () => undefined))).toBe(false);
  });

  it("shows each role the right posts and buttons", async () => {
    await act(async () => root.render(<App bos={bos()} />));
    await settle();
    await act(async () => button("Manage posts")!.click());
    await settle();
    const rows = () => [...el.querySelectorAll("tr[data-record]")].map((r) => r.querySelector("td")!.textContent);
    const pick = async (t: string) => {
      await act(async () => ([...el.querySelectorAll("tr[data-record]")].find((r) => r.textContent!.includes(t)) as HTMLElement).click());
    };
    // admin: everything
    expect(rows().length).toBe(8); // 9 posts, 8 per page
    expect(button("New post")).toBeDefined();
    expect(button("Authors")).toBeDefined();
    // author: published + own draft; edits own only
    await actAs("author");
    expect(rows()).toContain("Author's unfinished draft");
    expect(rows()).not.toContain("Editor's draft roadmap");
    expect(button("Authors")).toBeUndefined();
    await pick("Author's unfinished draft");
    expect(button("Edit")).toBeDefined();
    expect(button("Delete")).toBeDefined();
    await pick("Hello, world");
    expect(button("Edit")).toBeUndefined();
    // viewer: published only, nothing to change
    await actAs("viewer");
    expect(rows()).not.toContain("Author's unfinished draft");
    expect(button("New post")).toBeUndefined();
    // editor: all, edits others' posts
    await actAs("editor");
    expect(el.querySelector(".bcrud-pager")?.textContent).toContain("Page 1 of 2");
    // Published only (one page): the default order is creation time, and the seed's posts can share a millisecond,
    // so which page "Hello, world" lands on in the full list is not fixed.
    const filter = el.querySelector('select[aria-label="Filter by status"]') as HTMLSelectElement;
    await act(async () => {
      filter.value = "published";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await pick("Hello, world");
    expect(button("Edit")).toBeDefined();
  });

  it("filters by status, and a new post gets slug, author and publish day; a repeated slug is refused", async () => {
    await act(async () => root.render(<App bos={bos()} />));
    await settle();
    await act(async () => button("Manage posts")!.click());
    await settle();
    const filter = el.querySelector('select[aria-label="Filter by status"]') as HTMLSelectElement;
    await act(async () => {
      filter.value = "draft";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(el.querySelector(".blog-shown")?.textContent).toBe("2 shown");
    await act(async () => button("New post")!.click());
    await waitForEditor(() => el.querySelector("form.bcrud-create")); // the body editor loads on demand
    const form = el.querySelector("form.bcrud-create") as HTMLFormElement;
    const set = (name: string, v: string) => {
      const i = form.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLSelectElement;
      const proto = i instanceof HTMLSelectElement ? HTMLSelectElement.prototype : i instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(i, v);
      i.dispatchEvent(new Event(i instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    };
    await act(async () => {
      set("title", "Hello, World");
      writeBody(form, "# hi"); // the body is the rich-text editor now, not a textarea
      set("status", "published");
    });
    await act(async () => form.requestSubmit());
    await settle();
    expect(form.querySelector('[data-field="slug"] .bcrud-error-line')?.textContent).toMatch(/hello-world.*already used/);
    await act(async () => set("title", "A brand new post"));
    await act(async () => form.requestSubmit());
    await settle();
    const detail = el.querySelector('[aria-label="Chosen post"]')!;
    expect(detail.textContent).toContain("a-brand-new-post");
    expect(detail.textContent).toContain("Ada Admin");
    expect(detail.querySelector("time")?.getAttribute("datetime")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("opens create, edit and the delete confirm in a dialog; Esc closes it, a confirmed delete removes the post", async () => {
    await act(async () => root.render(<App bos={bos()} />));
    await settle();
    await act(async () => button("Manage posts")!.click());
    await settle();
    const dialog = () => el.querySelector('[role="dialog"]');
    await act(async () => button("New post")!.click());
    expect(dialog()?.querySelector("form.bcrud-create")).not.toBeNull();
    expect(dialog()?.getAttribute("aria-modal")).toBe("true");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(dialog()).toBeNull();
    const row = () => [...el.querySelectorAll("tr[data-record]")].find((r) => r.textContent!.includes("Editor's draft roadmap")) as HTMLElement | undefined;
    await act(async () => row()!.click());
    await act(async () => button("Edit")!.click());
    expect(dialog()?.querySelector("form.bcrud-edit")).not.toBeNull();
    await act(async () => (dialog()!.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click());
    expect(dialog()).toBeNull();
    await act(async () => button("Delete")!.click());
    expect(dialog()?.querySelector('[role="alertdialog"]')?.textContent).toContain("Editor's draft roadmap");
    await act(async () => ([...dialog()!.querySelectorAll("button")].find((b) => b.textContent === "Delete") as HTMLButtonElement).click());
    await settle();
    expect(dialog()).toBeNull();
    expect(row()).toBeUndefined();
    expect(el.querySelector(".blog-shown")?.textContent).toBe("8 shown");
  });
  it("opens Authors without a render loop and lists the authors", async () => {
    const b = bos();
    let lists = 0;
    const call = b.call.bind(b);
    (b as { call: typeof b.call }).call = (c, a) => {
      if (String(c).includes("list")) lists++;
      return call(c, a);
    };
    await act(async () => root.render(<App bos={b} />));
    await settle();
    await act(async () => button("Authors")!.click());
    await settle();
    const before = lists;
    await settle();
    expect(lists - before).toBe(0); // quiet once open: no list after list
    const names = [...el.querySelectorAll("tbody tr")].map((r) => r.textContent);
    expect(names.length).toBeGreaterThan(1);
    expect(names.join()).toContain("Editor");
  });
});
