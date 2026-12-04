// SPDX-License-Identifier: Apache-2.0
// BLOG-SYNC-1 integration: the sync engine against a real StarbaseCMS through its normal collections API, with the Blog's
// own posts definition and checks on the local side. Runs only when a test instance is given (it is skipped otherwise):
//   STARBASE_TEST_URL=http://127.0.0.1:<port>/api  STARBASE_TEST_USER=<email>  STARBASE_TEST_PASSWORD=<pw>
// The instance serves test/starbase (collections posts and posts2, an auth collection people); see README "Sync".
import { checksOf, memoryStore, type RecordStore } from "@battalion/crud";
import { describe, expect, it } from "vitest";
import { kinds, posts } from "../src/blog";
import { blogCopy } from "../src/sync";
import { memoryMeta, recordLocalStore, resolveConflict, starbaseCollection, syncOnce } from "../src/ext/sync";

const URL_ = process.env.STARBASE_TEST_URL;
const USER = process.env.STARBASE_TEST_USER ?? "";
const PASSWORD = process.env.STARBASE_TEST_PASSWORD ?? "";
const run = URL_ ? describe : describe.skip;

// One sign-in for the test's own calls: Starbase allows 10 sign-ins per identifier per 5 minutes.
let cachedToken: string | undefined;
async function token(): Promise<string> {
  if (cachedToken) return cachedToken;
  const r = await fetch(`${URL_}/v1/c/people/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier: USER, password: PASSWORD }) });
  expect(r.status).toBe(200);
  cachedToken = ((await r.json()) as { access_token: string }).access_token;
  return cachedToken;
}

/** The server as another client or the CMS admin sees it: plain REST calls. */
async function server(collection: string) {
  const auth = { authorization: `Bearer ${await token()}` };
  const all = async (): Promise<Record<string, unknown>[]> => {
    const out: Record<string, unknown>[] = [];
    let cursor: string | null = null;
    do {
      const r = await fetch(`${URL_}/v1/c/${collection}?limit=100${cursor ? `&cursor=${cursor}` : ""}`, { headers: auth });
      const j = (await r.json()) as { items: Record<string, unknown>[]; nextCursor: string | null };
      out.push(...j.items);
      cursor = j.nextCursor;
    } while (cursor);
    return out;
  };
  return {
    all,
    byUid: async (uid: string) => (await all()).find((d) => d.uid === uid),
    /** Edit by hand: change fields, keep the rev (what a person in the CMS admin does). */
    edit: async (id: string, fields: Record<string, unknown>) => {
      const r = await fetch(`${URL_}/v1/c/${collection}/${id}`, { method: "PATCH", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(fields) });
      expect(r.status).toBe(200);
    },
    /** Hard-delete every document (a clean collection for the test). */
    clear: async () => {
      for (const d of await all()) await fetch(`${URL_}/v1/c/${collection}/${String(d.id)}`, { method: "DELETE", headers: auth });
    },
  };
}

function blogSide(collection: string) {
  const records = memoryStore(posts, { checks: checksOf(kinds) });
  const local = recordLocalStore(records, memoryMeta());
  const remote = starbaseCollection({ url: URL_!, collection, auth: { kind: "login", authCollection: "people", identifier: USER }, secret: async () => PASSWORD });
  return { records, local, remote };
}

const BODY = "Hello from the **Blog**.";

run("sync against a local Starbase (collections API as it is)", () => {
  it("test connection: ok with the right credentials, a clear refusal with a wrong password or collection", async () => {
    const { remote } = blogSide("posts");
    expect(await remote.test()).toMatchObject({ ok: true });
    const bad = starbaseCollection({ url: URL_!, collection: "posts", auth: { kind: "login", authCollection: "people", identifier: USER }, secret: async () => "wrong-password-x" });
    expect((await bad.test()).ok).toBe(false);
    const missing = starbaseCollection({ url: URL_!, collection: "nothere", auth: { kind: "login", authCollection: "people", identifier: USER }, secret: async () => PASSWORD });
    expect((await missing.test()).message).toMatch(/No collection "nothere"/);
  });

  it("push, pull, hand edit, conflict + pick, delete, and a full push to an empty collection", async () => {
    const srv = await server("posts");
    await srv.clear();
    const { records, local, remote } = blogSide("posts");

    // 1. A local post appears on the server.
    const p = await records.create({ title: "Synced post", slug: "synced-post", status: "draft", body: BODY, tags: ["sync", "test"] });
    const s1 = await syncOnce(local, remote);
    expect(s1.errors).toEqual([]);
    expect(s1.pushed).toEqual([p.id]);
    const onServer = await srv.byUid(p.id);
    expect(onServer).toMatchObject({ title: "Synced post", slug: "synced-post", status: "draft", tags: ["sync", "test"], deleted: false });
    expect(onServer!.body).toEqual((await records.get(p.id))!.body); // the body value as the Blog stores it

    // 2. The server document edited by hand appears locally.
    await srv.edit(String(onServer!.id), { title: "Edited on the server", excerpt: "From Starbase." });
    const s2 = await syncOnce(local, remote);
    expect(s2.errors).toEqual([]);
    expect(s2.pulled).toEqual([p.id]);
    expect(await records.get!(p.id)).toMatchObject({ title: "Edited on the server", excerpt: "From Starbase." });

    // 3. Both sides edited: a conflict, nothing overwritten; keep both picks; both sides match.
    await records.update!(p.id, { ...(await values(records, p.id)), title: "Edited here" });
    await srv.edit(String(onServer!.id), { title: "Edited there" });
    const s3 = await syncOnce(local, remote);
    expect(s3.conflicts).toEqual([p.id]);
    expect((await records.get!(p.id))!.title).toBe("Edited here");
    expect((await srv.byUid(p.id))!.title).toBe("Edited there");
    await resolveConflict(local, remote, p.id, { kind: "both", copy: blogCopy });
    const titlesHere = (await records.list()).records.map((r) => r.title).sort();
    const titlesThere = (await srv.all()).filter((d) => !d.deleted).map((d) => d.title).sort();
    expect(titlesHere).toEqual(["Edited here (local copy)", "Edited there"]);
    expect(titlesThere).toEqual(titlesHere);

    // ... and keep local on a second conflict: the server takes the local version.
    await records.update!(p.id, { ...(await values(records, p.id)), title: "Mine" });
    await srv.edit(String(onServer!.id), { title: "Theirs" });
    expect((await syncOnce(local, remote)).conflicts).toEqual([p.id]);
    await resolveConflict(local, remote, p.id, { kind: "local" });
    expect((await srv.byUid(p.id))!.title).toBe("Mine");
    const quiet = await syncOnce(local, remote);
    expect([quiet.pushed, quiet.pulled, quiet.conflicts, quiet.errors]).toEqual([[], [], [], []]);

    // 4. A delete travels as a tombstone.
    await records.remove!(p.id);
    const s4 = await syncOnce(local, remote);
    expect(s4.deletedRemote).toEqual([p.id]);
    expect(await srv.byUid(p.id)).toMatchObject({ deleted: true });

    // 5. A new empty collection: a full push of what is here.
    const empty = await server("posts2");
    await empty.clear();
    const other = starbaseCollection({ url: URL_!, collection: "posts2", auth: { kind: "login", authCollection: "people", identifier: USER }, secret: async () => PASSWORD });
    const s5 = await syncOnce(local, other);
    expect(s5.errors).toEqual([]);
    expect(s5.fullPush).toBe(true);
    expect((await empty.all()).map((d) => d.title)).toEqual(["Edited here (local copy)"]);
  }, 60_000);
});

async function values(records: RecordStore, id: string) {
  const { id: _i, createdAt: _c, updatedAt: _u, ...v } = (await records.get(id))!;
  return v;
}
