// SPDX-License-Identifier: Apache-2.0
// The generic modules of src/ext over the vendored SDK, as it is.
import { BUILTIN_KINDS, checksOf, loadCollection, memoryStore, rulesOf, StoreError, type CrudRecord } from "@battalion/crud";
import { describe, expect, it } from "vitest";
import { guardStore, type Can } from "../src/ext/access";
import { EXT_KINDS, tagsCheck, urlCheck } from "../src/ext/kinds";
import { markdownText, renderMarkdown } from "../src/ext/markdown";
import { slugify, whereRecords, withRules } from "../src/ext/rules";

const kinds = { ...BUILTIN_KINDS, ...EXT_KINDS };
const checks = checksOf(kinds);
const c = loadCollection({
  format: 1, slug: "items", fields: [
    { name: "title", type: "text", required: true },
    { name: "slug", type: "text", unique: true, slugFrom: "title" },
    { name: "owner", type: "text" },
    { name: "state", type: "select", options: ["draft", "live"] },
    { name: "labels", type: "tags", maxItems: 3 },
    { name: "site", type: "url" },
    { name: "body", type: "markdown" },
  ],
}, Object.keys(kinds), rulesOf(kinds));
const at = "2026-11-29T10:00:00.000Z";

describe("kinds", () => {
  it("are registered through the SDK's own extension point and check their options", () => {
    expect(() => loadCollection({ format: 1, slug: "x", fields: [{ name: "t", type: "tags", maxItems: 0 }] }, Object.keys(kinds), rulesOf(kinds))).toThrow(/maxItems/);
  });
  it("tags", () => {
    expect(tagsCheck.check(c.fields[4]!, " a, b ,A,, c")).toEqual({ value: ["a", "b", "c"] });
    expect(tagsCheck.check(c.fields[4]!, "a,b,c,d").error).toMatch(/at most 3/);
  });
  it("url", () => {
    expect(urlCheck.check(c.fields[5]!, "https://x.dev/a.png")).toEqual({ value: "https://x.dev/a.png" });
    expect(urlCheck.check(c.fields[5]!, "javascript:alert(1)").error).toBeDefined();
  });
});

describe("markdown", () => {
  it("renders the subset and never lets HTML or a script url through", () => {
    expect(renderMarkdown("# T\n\n**b** *e* `c`\n\n- one")).toContain("<h1>T</h1>");
    const h = renderMarkdown('<script>x</script> [x](javascript:alert(1)) <img src=x onerror=y>');
    expect(h).not.toMatch(/<script|<img src=x|href="javascript/);
    expect(markdownText("## Hi **a** [b](https://c)")).toBe("Hi a b");
  });
});

describe("withRules", () => {
  it("fills the slug, refuses a repeat on create and update, allows the record itself", async () => {
    let n = 0;
    const s = withRules(memoryStore(c, { checks, makeId: () => `id${++n}` }), c);
    expect(slugify(" Héllo, World! ")).toBe("hello-world");
    expect((await s.create({ title: "Hello" })).slug).toBe("hello");
    const e = await s.create({ title: "HELLO" }).catch((x) => x);
    expect(e).toBeInstanceOf(StoreError);
    expect((e as StoreError).fields?.slug).toMatch(/already used/);
    const two = await s.create({ title: "Other" });
    await expect(s.update!(two.id, { title: "x", slug: "hello" })).rejects.toThrow(/already used/);
    await expect(s.update!("id1", { title: "Hello 2", slug: "hello" })).resolves.toMatchObject({ slug: "hello" });
  });
  it("beforeWrite sees the stored record", async () => {
    const s = withRules(memoryStore(c, { checks }), c, { beforeWrite: (v, cur) => ({ ...v, owner: cur ? `was ${String(cur.state)}` : "new" }) });
    const r = await s.create({ title: "a", state: "draft" });
    expect(r.owner).toBe("new");
    expect((await s.update!(r.id, { title: "a", state: "live" })).owner).toBe("was draft");
  });
});

const recs = (): CrudRecord[] => [
  { id: "1", createdAt: at, updatedAt: at, title: "Mine", owner: "u1", state: "draft", labels: ["a"] },
  { id: "2", createdAt: at, updatedAt: at, title: "Theirs", owner: "u2", state: "live", labels: ["b", "a"] },
  { id: "3", createdAt: at, updatedAt: at, title: "Hidden", owner: "u2", state: "draft" },
];
const can: Can = (action, r, v) => {
  if (action === "create") return v === undefined || v.owner === "u1";
  if (action === "read") return r?.state === "live" || r?.owner === "u1";
  if (action === "update") return r?.owner === "u1";
  return false;
};

describe("guardStore", () => {
  it("filters reads and refuses writes with forbidden", async () => {
    const g = guardStore(memoryStore(c, { checks, records: recs() }), can);
    expect((await g.list()).records.map((r) => r.id)).toEqual(["1", "2"]);
    expect(await g.get("3")).toBeUndefined();
    await expect(g.update!("2", { title: "x" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(g.remove!("1")).rejects.toMatchObject({ code: "forbidden" });
    await expect(g.create({ title: "x", owner: "u2" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(g.update!("1", { title: "Mine 2", owner: "u1" })).resolves.toMatchObject({ title: "Mine 2" });
  });
});

describe("whereRecords", () => {
  it("equality, any of a list, list fields", () => {
    expect(whereRecords(recs(), { state: "draft" }).map((r) => r.id)).toEqual(["1", "3"]);
    expect(whereRecords(recs(), { owner: ["u1", "u2"], state: "live" }).map((r) => r.id)).toEqual(["2"]);
    expect(whereRecords(recs(), { labels: "a" }).length).toBe(2);
    expect(whereRecords(recs(), undefined).length).toBe(3);
  });
});
