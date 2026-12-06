// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
// The slug: made from the title and locked; unlock to edit; re-lock re-derives; a published post's address stays.
import { BUILTIN_KINDS, CollectionProvider, CreateView, EditView, loadCollection, memoryStore, rulesOf, type CrudRecord } from "@battalion/crud";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXT_KINDS } from "../src/ext/kinds";
import { slugify, withRules } from "../src/ext/rules";
import { freeSlug, HiddenInput, SlugInput } from "../src/ext/slug";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const kinds = { ...BUILTIN_KINDS, ...EXT_KINDS };
const c = loadCollection({
  format: 1, slug: "posts", fields: [
    { name: "title", type: "text", required: true },
    { name: "slug", type: "text", unique: true, slugFrom: "title", maxLength: 80, pattern: "[a-z0-9]+(-[a-z0-9]+)*" },
    { name: "slugLocked", type: "boolean" },
    { name: "status", type: "select", options: ["draft", "published"] },
  ],
}, Object.keys(kinds), rulesOf(kinds));
const inputs = { slug: SlugInput, slugLocked: HiddenInput };

describe("slugify", () => {
  it("lowercases, folds accents, collapses and trims dashes, caps the length", () => {
    expect(slugify("  Héllo,   Wörld!! ")).toBe("hello-world");
    expect(slugify("--A -- B--")).toBe("a-b");
    expect(slugify("Crème brûlée & Co.")).toBe("creme-brulee-co");
    expect(slugify("!!!")).toBe("");
    const long = slugify("word ".repeat(40));
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("-")).toBe(false);
  });
  it("suggests the first free -N", () => {
    expect(freeSlug("a", () => false)).toBe("a");
    expect(freeSlug("a", (s) => ["a", "a-2"].includes(s))).toBe("a-3");
  });
});

describe("the slug field", () => {
  let el: HTMLDivElement;
  let root: Root;
  beforeEach(() => { el = document.createElement("div"); document.body.append(el); root = createRoot(el); });
  afterEach(() => { act(() => root.unmount()); el.remove(); });
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
  const input = (n: string) => el.querySelector(`[name="${n}"]`) as HTMLInputElement;
  const type = (n: string, v: string) => act(async () => {
    const i = input(n);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(i, v);
    i.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const lock = () => el.querySelector(".bl-slug-lock") as HTMLButtonElement;
  const hint = () => el.querySelector("[data-testid=slug-hint]") as HTMLElement;
  const click = (b: HTMLElement) => act(async () => b.click());

  async function mount(seed: Partial<CrudRecord>[], edit?: number) {
    const store = withRules(memoryStore(c), c);
    const made: CrudRecord[] = [];
    for (const s of seed) made.push(await store.create(s as never));
    await act(async () => root.render(
      <CollectionProvider collection={c} store={store} kinds={EXT_KINDS} inputs={inputs}>
        {edit === undefined ? <CreateView heading={false} initial={{ status: "draft" }} /> : <EditView heading={false} record={made[edit]!} />}
      </CollectionProvider>,
    ));
    await settle();
    return store;
  }

  it("follows the title while locked, read-only, with an accessible lock button", async () => {
    await mount([]);
    expect(input("slug").readOnly).toBe(true);
    expect(lock().getAttribute("aria-label")).toBe("Unlock to edit the slug");
    expect(lock().title).toBe("Unlock to edit the slug");
    expect(hint().textContent).toBe("Made from the title. Unlock it to write your own.");
    await type("title", "Hello, Wörld");
    expect(input("slug").value).toBe("hello-world");
    await type("title", "Another one");
    expect(input("slug").value).toBe("another-one");
  });

  it("stops following after unlock, normalises on blur, and re-lock re-derives", async () => {
    await mount([]);
    await type("title", "First title");
    await click(lock());
    expect(input("slug").readOnly).toBe(false);
    expect(lock().getAttribute("aria-label")).toBe("Lock the slug to the title");
    expect(lock().title).toBe("Lock the slug to the title");
    expect(hint().textContent).toBe("Your own address. Lock it to make it from the title again.");
    await type("slug", "My Own  Slug-");
    expect(input("slug").value).toBe("my-own-slug-");
    await act(async () => { input("slug").dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    expect(input("slug").value).toBe("my-own-slug");
    await type("title", "Second title");
    expect(input("slug").value).toBe("my-own-slug");
    await click(lock());
    expect(input("slug").value).toBe("second-title");
    expect(input("slug").readOnly).toBe(true);
  });

  it("does not move a published post's slug when the title changes, and warns", async () => {
    await mount([{ title: "Live post", status: "published" }], 0);
    expect(input("slug").value).toBe("live-post");
    expect(input("slug").readOnly).toBe(true);
    expect(el.textContent).toContain("Changing the slug changes the post's address");
    await type("title", "Renamed post");
    expect(input("slug").value).toBe("live-post");
  });

  it("lets a draft made from its title follow it", async () => {
    await mount([{ title: "Draft one", status: "draft" }], 0);
    await type("title", "Draft two");
    expect(input("slug").value).toBe("draft-two");
  });

  it("shows a taken slug inline and offers -2; the record's own slug is fine", async () => {
    await mount([{ title: "Taken", status: "draft" }]);
    await type("title", "Taken");
    const msg = el.querySelector('[data-testid="slug-taken"]')!;
    expect(msg.textContent).toMatch(/taken.*already used.*taken-2/);
    await click(msg.querySelector("button")!);
    expect(input("slug").value).toBe("taken-2");
    expect(input("slug").readOnly).toBe(false);
    expect(el.querySelector('[data-testid="slug-taken"]')).toBeNull();
  });

  it("saves slugLocked with the post", async () => {
    const store = await mount([]);
    await type("title", "Saved one");
    await act(async () => el.querySelector("form")!.requestSubmit());
    await settle();
    const rec = (await store.list()).records.find((r) => r.title === "Saved one")!;
    expect(rec.slug).toBe("saved-one");
    expect(rec.slugLocked).toBe(true);
  });
});
