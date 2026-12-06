// SPDX-License-Identifier: Apache-2.0
// BLOG-SYNC-1: the rev, merge and conflict rules of src/ext/sync, over memory stores, and the Starbase mapping over a
// fake fetch. The same engine against a real Starbase: sync.starbase.test.ts.
import { describe, expect, it } from "vitest";
import {
  canonical, contentHash, decodeDoc, diffFields, encodeDoc, memoryMeta, memoryRecords, memoryRemote, nextRev, recordLocalStore,
  resolveConflict, revGen, starbaseCollection, syncOnce, toCamel, toSnake, connectionProblems, RemoteConflictError,
  type LocalStore, type Records,
} from "../src/ext/sync";

function setup(key = "memory:posts") {
  const records = memoryRecords();
  const local = recordLocalStore(records, memoryMeta());
  const remote = memoryRemote(key);
  return { records, local, remote };
}

async function only(records: Records & { all(): { id: string }[] }) {
  return (await records.list()).records;
}

describe("revs", () => {
  it("canonical JSON sorts keys at every level and drops undefined", () => {
    expect(canonical({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } })).toBe('{"a":{"d":[1,{"y":2,"z":1}]},"b":1}');
  });
  it("a rev is generation-hash; the generation follows the parent (or the larger of two for a merge)", () => {
    const r1 = nextRev({ t: "a" }, false, undefined);
    expect(r1).toMatch(/^1-[0-9a-f]{16}$/);
    const r2 = nextRev({ t: "b" }, false, r1);
    expect(revGen(r2)).toBe(2);
    expect(revGen(nextRev({ t: "m" }, false, r2, "7-0000000000000000"))).toBe(8);
  });
  it("the same content after different parents gives different revs but the same content hash", () => {
    expect(nextRev({ t: "x" }, false, "1-aaaaaaaaaaaaaaaa")).not.toBe(nextRev({ t: "x" }, false, "1-bbbbbbbbbbbbbbbb"));
    expect(contentHash({ a: 1, b: 2 }, false)).toBe(contentHash({ b: 2, a: 1 }, false));
    expect(contentHash({ a: 1 }, true)).toBe(contentHash(null, true));
  });
});

describe("the local store", () => {
  it("a new record gets a first rev; an edit found at scan gets a child rev; a removed record becomes a tombstone", async () => {
    const { records, local } = setup();
    const r = await records.create({ title: "One" });
    const [a] = await local.scan();
    expect(a).toMatchObject({ uid: r.id, deleted: false, values: { title: "One" } });
    expect(revGen(a!.rev)).toBe(1);
    expect((await local.scan())[0]!.rev).toBe(a!.rev); // nothing changed, no new rev

    await records.update!(r.id, { title: "Two" });
    const [b] = await local.scan();
    expect(b!.parentRev).toBe(a!.rev);
    expect(revGen(b!.rev)).toBe(2);

    await records.remove!(r.id);
    const [c] = await local.scan();
    expect(c).toMatchObject({ uid: r.id, deleted: true, values: null, parentRev: b!.rev });
    const h = await local.history(r.id);
    expect(h.map((x) => x.rev)).toEqual([c!.rev, b!.rev, a!.rev]);
  });

  it("keeps at most maxRevisions per document", async () => {
    const records = memoryRecords();
    const local = recordLocalStore(records, memoryMeta(), { maxRevisions: 3 });
    const r = await records.create({ n: 0 });
    for (let i = 1; i <= 6; i++) {
      await records.update!(r.id, { n: i });
      await local.scan();
    }
    expect((await local.history(r.id)).map((x) => x.values?.n)).toEqual([6, 5, 4]);
  });

  it("export then import into an empty store gives the same documents and revs", async () => {
    const a = setup();
    await a.records.create({ title: "Kept" });
    const gone = await a.records.create({ title: "Deleted" });
    await a.local.scan();
    await a.records.remove!(gone.id);
    const heads = await a.local.scan();
    const bundle = JSON.parse(JSON.stringify(await a.local.exportAll()));

    const b = setup();
    expect(await b.local.importAll(bundle)).toEqual({ imported: 2 });
    const again = await b.local.scan();
    expect(again.map((d) => [d.uid, d.rev, d.deleted]).sort()).toEqual(heads.map((d) => [d.uid, d.rev, d.deleted]).sort());
    expect((await only(b.records)).map((r) => r.title)).toEqual(["Kept"]);
    await expect(b.local.importAll({ format: "nope" } as never)).rejects.toThrow(/collection-sync/);
  });
});

describe("the sync", () => {
  it("a local post is pushed; a server edit is pulled; a local edit is pushed again", async () => {
    const { records, local, remote } = setup();
    const r = await records.create({ title: "Hello" });
    const s1 = await syncOnce(local, remote);
    expect(s1.pushed).toEqual([r.id]);
    expect(s1.fullPush).toBe(true);
    expect(remote.docs()[0]).toMatchObject({ uid: r.id, values: { title: "Hello" } });

    remote.edit(r.id, (d) => ({ ...d, values: { title: "From the server" }, parentRev: d.rev, rev: nextRev({ title: "From the server" }, false, d.rev) }));
    const s2 = await syncOnce(local, remote);
    expect(s2.pulled).toEqual([r.id]);
    expect((await only(records))[0]!.title).toBe("From the server");

    await records.update!(r.id, { title: "Local again" });
    const s3 = await syncOnce(local, remote);
    expect(s3.pushed).toEqual([r.id]);
    expect(remote.docs()[0]!.values).toEqual({ title: "Local again" });
    const s4 = await syncOnce(local, remote);
    expect([s4.pushed, s4.pulled, s4.conflicts]).toEqual([[], [], []]);
  });

  it("a post made on the server appears locally under the server's uid", async () => {
    const { records, local, remote } = setup();
    await remote.put({ uid: "srv-1", rev: nextRev({ title: "S" }, false, undefined), updatedAt: "t", deleted: false, values: { title: "S" } }, {});
    const s = await syncOnce(local, remote);
    expect(s.pulled).toEqual(["srv-1"]);
    expect((await only(records)).map((x) => x.title)).toEqual(["S"]);
    // A local edit of it goes back under the same uid.
    const rec = (await only(records))[0]!;
    await records.update!(rec.id, { title: "S2" });
    expect((await syncOnce(local, remote)).pushed).toEqual(["srv-1"]);
    expect(remote.docs().map((d) => d.uid)).toEqual(["srv-1"]);
  });

  it("deletes travel both ways as tombstones", async () => {
    const { records, local, remote } = setup();
    const a = await records.create({ title: "A" });
    const b = await records.create({ title: "B" });
    await syncOnce(local, remote);

    await records.remove!(a.id);
    const s1 = await syncOnce(local, remote);
    expect(s1.deletedRemote).toEqual([a.id]);
    expect(remote.docs().find((d) => d.uid === a.id)).toMatchObject({ deleted: true, values: null });

    remote.edit(b.id, (d) => ({ ...d, deleted: true, values: null, parentRev: d.rev, rev: nextRev(null, true, d.rev) }));
    const s2 = await syncOnce(local, remote);
    expect(s2.deletedLocal).toEqual([b.id]);
    expect(await only(records)).toEqual([]);
    expect((await syncOnce(local, remote)).errors).toEqual([]);
  });

  it("a document dropped on the server is deleted here, unless it was edited here since", async () => {
    const { records, local, remote } = setup();
    const a = await records.create({ title: "A" });
    const b = await records.create({ title: "B" });
    await records.create({ title: "C" }); // stays on the server (an emptied collection is a full push instead)
    await syncOnce(local, remote);
    remote.drop(a.id);
    remote.drop(b.id);
    await records.update!(b.id, { title: "B edited" });
    const s = await syncOnce(local, remote);
    expect(s.deletedLocal).toEqual([a.id]);
    expect(s.pushed).toEqual([b.id]); // an edit is never lost
    expect((await only(records)).map((r) => r.title).sort()).toEqual(["B edited", "C"]);
  });

  it("an empty collection (a new one, or the same connection pointed elsewhere) is a full push, never a local delete", async () => {
    const { records, local, remote } = setup();
    await records.create({ title: "A" });
    await records.create({ title: "B" });
    await syncOnce(local, remote);
    const empty = memoryRemote(remote.key); // same key, emptied
    const s = await syncOnce(local, empty);
    expect(s.fullPush).toBe(true);
    expect(s.pushed.length).toBe(2);
    expect(empty.docs().length).toBe(2);
    expect((await only(records)).length).toBe(2);

    const other = memoryRemote("memory:posts2"); // another collection: bases are per key
    const s2 = await syncOnce(local, other);
    expect(s2.pushed.length).toBe(2);
  });

  it("a server document edited by hand (same rev, new content) is pulled; with a local edit too it is a conflict", async () => {
    const { records, local, remote } = setup();
    const a = await records.create({ title: "A" });
    const b = await records.create({ title: "B" });
    await syncOnce(local, remote);
    remote.edit(a.id, (d) => ({ ...d, values: { title: "A by hand" } }));
    remote.edit(b.id, (d) => ({ ...d, values: { title: "B by hand" } }));
    await records.update!(b.id, { title: "B here" });
    const s = await syncOnce(local, remote);
    expect(s.pulled).toEqual([a.id]);
    expect(s.conflicts).toEqual([b.id]);
    expect((await only(records)).map((r) => r.title).sort()).toEqual(["A by hand", "B here"]);
    expect(remote.docs().find((d) => d.uid === b.id)!.values!.title).toBe("B by hand");
    // The server's version is kept in the history although it reuses an old rev.
    expect((await local.history(b.id)).find((h) => h.side)?.values?.title).toBe("B by hand");
    const again = await syncOnce(local, remote);
    expect([again.pulled, again.pushed]).toEqual([[], []]);
  });

  it("the same content on both sides with different revs joins without a conflict", async () => {
    const { records, local, remote } = setup();
    const a = await records.create({ title: "A" });
    await syncOnce(local, remote);
    await records.update!(a.id, { title: "Same" });
    remote.edit(a.id, (d) => ({ ...d, values: { title: "Same" }, parentRev: d.rev, rev: nextRev({ title: "Same" }, false, d.rev, "5-0000000000000000") }));
    const s = await syncOnce(local, remote);
    expect(s.converged).toEqual([a.id]);
    expect(s.conflicts).toEqual([]);
    expect((await local.scan())[0]!.rev).toBe(remote.docs()[0]!.rev);
  });
});

async function conflicted() {
  const env = setup();
  const a = await env.records.create({ title: "Base", excerpt: "e" });
  await syncOnce(env.local, env.remote);
  await env.records.update!(a.id, { title: "Local title", excerpt: "e" });
  env.remote.edit(a.id, (d) => {
    const values = { title: "Server title", excerpt: "e", tags: ["x"] };
    return { ...d, values, parentRev: d.rev, rev: nextRev(values, false, d.rev) };
  });
  const s = await syncOnce(env.local, env.remote);
  return { ...env, id: a.id, report: s };
}

describe("conflicts", () => {
  it("a post changed on both sides is never overwritten: both versions are kept and it is listed", async () => {
    const { local, remote, records, id, report } = await conflicted();
    expect(report.conflicts).toEqual([id]);
    expect((await only(records))[0]!.title).toBe("Local title");
    expect(remote.docs()[0]!.values!.title).toBe("Server title");
    const [c] = await local.conflicts(remote.key);
    expect(c!.local.values!.title).toBe("Local title");
    expect(c!.remote.values!.title).toBe("Server title");
    const h = await local.history(id);
    expect(h.find((x) => x.origin === "remote" && x.side)?.values?.title).toBe("Server title");
    // A second sync does not touch either side and keeps it open.
    const again = await syncOnce(local, remote);
    expect(again.conflicts).toEqual([id]);
    expect([again.pushed, again.pulled]).toEqual([[], []]);
  });

  it("keep local: a merge rev with both parents' generation goes to the server", async () => {
    const { local, remote, id } = await conflicted();
    const [c] = await local.conflicts(remote.key);
    await resolveConflict(local, remote, id, { kind: "local" });
    const doc = remote.docs()[0]!;
    expect(doc.values!.title).toBe("Local title");
    expect(revGen(doc.rev)).toBe(Math.max(revGen(c!.local.rev), revGen(c!.remote.rev)) + 1);
    expect(await local.conflicts(remote.key)).toEqual([]);
    expect((await local.history(id))[0]).toMatchObject({ origin: "merge", mergedFrom: c!.remote.rev });
    expect((await syncOnce(local, remote)).pushed).toEqual([]);
  });

  it("keep server: the server version becomes the local head", async () => {
    const { local, remote, records, id } = await conflicted();
    await resolveConflict(local, remote, id, { kind: "remote" });
    expect((await only(records))[0]).toMatchObject({ title: "Server title", tags: ["x"] });
    const s = await syncOnce(local, remote);
    expect([s.pushed, s.pulled, s.conflicts]).toEqual([[], [], []]);
  });

  it("keep both: the server version keeps the uid, the local one becomes a new post on both sides", async () => {
    const { local, remote, records, id } = await conflicted();
    await resolveConflict(local, remote, id, { kind: "both", copy: (v) => ({ ...v, title: `${String(v.title)} (local copy)` }) });
    expect((await only(records)).map((r) => r.title).sort()).toEqual(["Local title (local copy)", "Server title"]);
    expect(remote.docs().map((d) => d.values!.title).sort()).toEqual(["Local title (local copy)", "Server title"]);
    const s = await syncOnce(local, remote);
    expect([s.pushed, s.pulled, s.conflicts]).toEqual([[], [], []]);
  });

  it("manual merge: the picked fields are written to both sides", async () => {
    const { local, remote, records, id } = await conflicted();
    await resolveConflict(local, remote, id, { kind: "manual", values: { title: "Local title", excerpt: "e", tags: ["x"] } });
    expect((await only(records))[0]).toMatchObject({ title: "Local title", tags: ["x"] });
    expect(remote.docs()[0]!.values).toEqual({ title: "Local title", excerpt: "e", tags: ["x"] });
  });

  it("a server that moved again while the person picked refuses, and the conflict stays open", async () => {
    const { local, remote, id } = await conflicted();
    remote.edit(id, (d) => ({ ...d, values: { title: "Third" }, parentRev: d.rev, rev: nextRev({ title: "Third" }, false, d.rev) }));
    await expect(resolveConflict(local, remote, id, { kind: "local" })).rejects.toBeInstanceOf(RemoteConflictError);
    expect((await syncOnce(local, remote)).conflicts).toEqual([id]);
    const [c] = await local.conflicts(remote.key);
    expect(c!.remote.values!.title).toBe("Third");
  });

  it("the side-by-side diff marks the changed fields, in the given order first", () => {
    const d = diffFields({ title: "a", excerpt: "e", z: 1 }, { title: "b", excerpt: "e", tags: ["x"] }, ["title", "excerpt"]);
    expect(d.map((f) => [f.field, f.same])).toEqual([["title", false], ["excerpt", true], ["tags", false], ["z", false]]);
  });
});

describe("Starbase mapping", () => {
  it("record fields become snake_case document fields beside the bookkeeping, and back", () => {
    expect(toSnake("publishedAt")).toBe("published_at");
    expect(toCamel("slug_locked")).toBe("slugLocked");
    const doc = { uid: "u1", rev: "2-0123456789abcdef", parentRev: "1-0123456789abcdef", updatedAt: "2026-12-04T00:00:00.000Z", deleted: false, values: { title: "T", slugLocked: true, tags: ["a"] } };
    const enc = encodeDoc(doc, ["cover"]);
    expect(enc).toEqual({ cover: null, title: "T", slug_locked: true, tags: ["a"], uid: "u1", rev: doc.rev, parent_rev: doc.parentRev, deleted: false, client_updated_at: doc.updatedAt });
    const back = decodeDoc({ ...enc, id: "srv", created_at: "x", updated_at: "y" });
    expect(back).toEqual({ ...doc, remoteId: "srv" });
    expect(decodeDoc({ id: "x", title: "not synced" })).toBeUndefined();
  });

  it("an update reads the document first and refuses when its rev moved; 412 is a conflict too", async () => {
    const calls: { method: string; url: string; headers: Headers; body?: unknown }[] = [];
    let serverRev = "1-0123456789abcdef";
    let patchStatus = 200;
    const fakeFetch = (async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      calls.push({ method, url, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : undefined });
      const doc = { id: "srv", uid: "u1", rev: serverRev, deleted: false, title: "Old", cover: "c" };
      if (url.endsWith("/auth/login")) return Response.json({ access_token: "tok" });
      if (method === "GET") return Response.json(doc, { headers: { etag: '"4"' } });
      if (method === "PATCH") return patchStatus === 200 ? Response.json({ ...doc, ...(calls.at(-1)!.body as object) }) : Response.json({ error: "precondition_failed" }, { status: 412 });
      return new Response(null, { status: 500 });
    }) as unknown as typeof fetch;
    const remote = starbaseCollection({ url: "http://sb.test/api/", auth: { kind: "login", authCollection: "people", identifier: "a@b" }, secret: async () => "pw", fetch: fakeFetch });
    expect(remote.key).toBe("starbase:http://sb.test/api|posts");
    const next = { uid: "u1", rev: "2-0123456789abcdef", parentRev: serverRev, updatedAt: "t", deleted: false, values: { title: "New" } };

    const saved = await remote.put(next, { rev: serverRev, remoteId: "srv" });
    expect(saved.values).toEqual({ title: "New" });
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.headers.get("if-match")).toBe('"4"');
    expect(patch.headers.get("authorization")).toBe("Bearer tok");
    expect(patch.body).toMatchObject({ title: "New", cover: null, rev: next.rev });

    serverRev = "3-0123456789abcdef";
    await expect(remote.put(next, { rev: "1-0123456789abcdef", remoteId: "srv" })).rejects.toBeInstanceOf(RemoteConflictError);
    serverRev = "1-0123456789abcdef";
    patchStatus = 412;
    await expect(remote.put(next, { rev: serverRev, remoteId: "srv" })).rejects.toBeInstanceOf(RemoteConflictError);
  });

  it("test connection explains a 404 and a refused sign-in in words", async () => {
    const f404 = (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch;
    const t = await starbaseCollection({ url: "http://sb.test/api", auth: { kind: "none" }, fetch: f404 }).test();
    expect(t.ok).toBe(false);
    expect(t.message).toMatch(/No collection "posts"/);
    const t2 = await starbaseCollection({ url: "http://sb.test/api", auth: { kind: "token" }, secret: async () => undefined, fetch: f404 }).test();
    expect(t2.message).toMatch(/no token saved/);
  });

  it("a connection is checked field by field", () => {
    expect(connectionProblems({ name: "", url: "ftp://x", collection: "Posts", auth: { kind: "login", authCollection: "", identifier: "" } })).toEqual({
      name: expect.any(String), url: expect.any(String), collection: expect.any(String), authCollection: expect.any(String), identifier: expect.any(String),
    });
    expect(connectionProblems({ name: "CMS", url: "https://cms.example/api", collection: "posts", auth: { kind: "none" } })).toEqual({});
  });
});

// The engine is written against the interfaces only: a LocalStore from another adapter works the same.
export type _LocalStoreIsTheContract = LocalStore;
