// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
// BLOG-SYNC-1 views: the conflict picker (side by side, the four choices, manual merge by field) and the blog's "Keep
// both" copy rule.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryMeta, memoryRecords, recordLocalStore, type Conflict, type Resolution } from "../src/ext/sync";
import { blogCopy } from "../src/sync";
import { ConflictPicker, HistoryDialog, shown } from "../src/SyncPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const conflict: Conflict = {
  uid: "u1",
  at: "2026-12-04T10:00:00.000Z",
  local: { uid: "u1", rev: "3-aaaaaaaaaaaaaaaa", parentRev: "2-cccccccccccccccc", updatedAt: "2026-12-04T09:00:00.000Z", deleted: false, values: { title: "Mine", excerpt: "same", tags: ["a"] } },
  remote: { uid: "u1", rev: "3-bbbbbbbbbbbbbbbb", parentRev: "2-cccccccccccccccc", updatedAt: "2026-12-04T09:30:00.000Z", deleted: false, values: { title: "Theirs", excerpt: "same", tags: ["a", "b"] }, remoteId: "s1" },
};

describe("the conflict picker", () => {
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

  const button = (text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === text)!;

  it("shows both versions side by side with the changed fields marked, and each choice settles it", async () => {
    const onPick = vi.fn<(how: Resolution) => Promise<void>>(async () => {});
    await act(async () => root.render(<ConflictPicker conflict={conflict} onPick={onPick} onClose={() => {}} />));
    const rows = [...el.querySelectorAll(".bl-diff-row:not(.bl-diff-head)")].map((r) => [r.querySelector(".bl-diff-field")!.textContent, (r as HTMLElement).dataset.changed ?? ""]);
    expect(rows).toEqual([["Title", "true"], ["Excerpt", ""], ["Tags", "true"]]);
    expect(el.textContent).toContain("Mine");
    expect(el.textContent).toContain("Theirs");
    expect(el.textContent).toContain("2 fields differ");

    for (const [i, [text, kind]] of ([["Keep local", "local"], ["Keep server", "remote"], ["Keep both", "both"]] as const).entries()) {
      // A pick leaves the picker busy until its page closes it: a fresh one per choice.
      await act(async () => root.render(<ConflictPicker key={i} conflict={conflict} onPick={onPick} onClose={() => {}} />));
      await act(async () => button(text).click());
      expect(onPick.mock.lastCall![0].kind).toBe(kind);
    }
  });

  it("manual merge takes each changed field from the side picked", async () => {
    const onPick = vi.fn<(how: Resolution) => Promise<void>>(async () => {});
    await act(async () => root.render(<ConflictPicker conflict={conflict} onPick={onPick} onClose={() => {}} />));
    await act(async () => button("Manual merge").click());
    const tagsFromServer = el.querySelector<HTMLInputElement>('input[aria-label="Tags from the server"]')!;
    await act(async () => tagsFromServer.click());
    await act(async () => button("Save the merge").click());
    expect(onPick.mock.lastCall![0]).toEqual({ kind: "manual", values: { title: "Mine", excerpt: "same", tags: ["a", "b"] } });
  });

  it("says why when the server moved again while picking", async () => {
    const onPick = vi.fn(async () => {
      throw new Error('"u1" changed on the server');
    });
    await act(async () => root.render(<ConflictPicker conflict={conflict} onPick={onPick} onClose={() => {}} />));
    await act(async () => button("Keep local").click());
    expect(el.querySelector('[role="alert"]')!.textContent).toMatch(/changed on the server\. Sync again, then pick again/);
  });
});

describe("the revision history", () => {
  it("lists a post's revisions newest first, the current one marked, and renders once", async () => {
    const records = memoryRecords();
    const local = recordLocalStore(records, memoryMeta());
    const r = await records.create({ title: "One", status: "draft" });
    await local.scan();
    await records.update!(r.id, { title: "Two", status: "published" });
    const [head] = await local.scan();
    const history = vi.spyOn(local, "history");
    const el = document.createElement("div");
    document.body.append(el);
    const root = createRoot(el);
    await act(async () => root.render(<HistoryDialog doc={head!} local={local} onClose={() => {}} />));
    const items = [...document.querySelectorAll(".bl-history li")];
    expect(items.map((li) => (li as HTMLElement).dataset.head ?? "")).toEqual(["true", ""]);
    expect(items[0]!.textContent).toContain("Two");
    expect(items[1]!.textContent).toContain("One");
    expect(history).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    el.remove();
  });
});

describe("blog rules for sync", () => {
  it("Keep both makes a draft copy with a marked title and a slug that stays valid", () => {
    expect(blogCopy({ title: "Hello", slug: "hello", status: "published" })).toEqual({ title: "Hello (local copy)", slug: "hello-local-copy", slugLocked: true, status: "draft" });
    const long = blogCopy({ title: "x", slug: "a".repeat(80) }).slug as string;
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
  it("values read in words in the diff", () => {
    expect(shown(undefined)).toBe("—");
    expect(shown(true)).toBe("Yes");
    expect(shown(["a", "b"])).toBe("a, b");
    expect(shown({ editor: "markdown", format: "markdown", body: "**Hi**" })).toBe("Hi");
  });
});
