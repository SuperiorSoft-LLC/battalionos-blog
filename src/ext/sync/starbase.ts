// SPDX-License-Identifier: Apache-2.0
// RemoteCollection over a StarbaseCMS collection, through its normal REST API as it is (no Starbase feature added):
//   list    GET  <url>/v1/c/<collection>?limit=&cursor=      pages of {items, nextCursor}
//   get     GET  <url>/v1/c/<collection>/<id>                ETag: "<version>"
//   create  POST <url>/v1/c/<collection>                     Idempotency-Key
//   update  PATCH <url>/v1/c/<collection>/<id>               If-Match: "<version>" (412 when it moved)
// The document is a plain one: the record's fields as top-level fields (camelCase -> snake_case, the names Starbase
// accepts) plus the sync's bookkeeping as ordinary fields: uid, rev, parent_rev, deleted, client_updated_at.
import { isRev } from "./rev";
import { RemoteConflictError, RemoteError, type RemoteCollection, type RemoteDoc, type SyncDoc, type TestResult, type Values } from "./types";

export type StarbaseAuth =
  | { kind: "none" }
  /** A bearer token (the secret). */
  | { kind: "token" }
  /** Sign in to an auth collection with an identifier and a password (the secret). */
  | { kind: "login"; authCollection: string; identifier: string };

export interface StarbaseOptions {
  /** The instance's API base, with its route prefix: `https://cms.example/api`. */
  url: string;
  /** The collection name. Default `posts`. */
  collection?: string;
  auth: StarbaseAuth;
  /** The token or the password, asked for when needed (kept in a SecretStore, never here). */
  secret?: () => Promise<string | undefined>;
  /** Documents per list page. Default 100. */
  pageSize?: number;
  /** Pages read at most per list (a bound, a setting). Default 1000. */
  maxPages?: number;
  /** Server fields that are not the record's values. Default: id, created_at, updated_at, owner, version. */
  serverFields?: readonly string[];
  fetch?: typeof fetch;
}

const BOOK = ["uid", "rev", "parent_rev", "deleted", "client_updated_at"];
const SERVER = ["id", "created_at", "updated_at", "owner", "version"];

export const toSnake = (s: string) => s.replace(/[A-Z]/g, (m) => "_" + m.toLowerCase());
export const toCamel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** The API base without a trailing slash; only http(s). */
export function cleanUrl(url: string): string {
  const u = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+/i.test(u)) throw new RemoteError("the server url is http:// or https:// and a host", undefined, "bad_url");
  return u;
}

const COLLECTION = /^[a-z][a-z0-9_-]{0,62}$/;

/** A record's values as document fields (and the bookkeeping). `nullFor`: fields to clear (they were there, now absent). */
export function encodeDoc(doc: SyncDoc, nullFor: readonly string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of nullFor) out[f] = null;
  if (!doc.deleted && doc.values) for (const [k, v] of Object.entries(doc.values)) if (v !== undefined) out[toSnake(k)] = v;
  out.uid = doc.uid;
  out.rev = doc.rev;
  out.parent_rev = doc.parentRev ?? null;
  out.deleted = doc.deleted;
  out.client_updated_at = doc.updatedAt;
  return out;
}

/** A document as a RemoteDoc; undefined when it is not one the sync made (no uid or rev). */
export function decodeDoc(d: Record<string, unknown>, serverFields: readonly string[] = SERVER): RemoteDoc | undefined {
  if (typeof d.uid !== "string" || !d.uid || !isRev(d.rev)) return undefined;
  const skip = new Set([...BOOK, ...serverFields]);
  const deleted = d.deleted === true;
  const values: Values = {};
  for (const [k, v] of Object.entries(d)) if (!skip.has(k) && v !== null && v !== undefined) values[toCamel(k)] = v;
  return {
    uid: d.uid,
    rev: d.rev,
    parentRev: typeof d.parent_rev === "string" && d.parent_rev ? d.parent_rev : undefined,
    updatedAt: typeof d.client_updated_at === "string" ? d.client_updated_at : typeof d.updated_at === "string" ? d.updated_at : "",
    deleted,
    values: deleted ? null : values,
    remoteId: typeof d.id === "string" ? d.id : undefined,
  };
}

export function starbaseCollection(o: StarbaseOptions): RemoteCollection {
  const base = cleanUrl(o.url);
  const name = o.collection?.trim() || "posts";
  if (!COLLECTION.test(name)) throw new RemoteError(`"${name}" is not a collection name (lowercase letters, digits, - and _)`, undefined, "bad_collection");
  const col = `${base}/v1/c/${name}`;
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const pageSize = o.pageSize ?? 100;
  const maxPages = o.maxPages ?? 1000;
  const serverFields = o.serverFields ?? SERVER;
  let token: string | undefined;

  async function signIn(): Promise<string | undefined> {
    if (o.auth.kind === "none") return undefined;
    const secret = await o.secret?.();
    if (!secret) throw new RemoteError(o.auth.kind === "token" ? "no token saved for this connection" : "no password saved for this connection", 401, "no_secret");
    if (o.auth.kind === "token") return secret;
    const r = await raw(`${base}/v1/c/${o.auth.authCollection}/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier: o.auth.identifier, password: secret }),
    });
    if (!r.ok) throw await refusal(r, "sign-in refused");
    const j = (await r.json()) as { access_token?: string };
    if (!j.access_token) throw new RemoteError("the sign-in answer has no access token", r.status, "bad_answer");
    return j.access_token;
  }

  async function raw(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, init);
    } catch (e) {
      throw new RemoteError(`could not reach ${base}: ${e instanceof Error ? e.message : String(e)}`, undefined, "unreachable");
    }
  }

  /** One authorised call; a 401 signs in again once (an expired token). */
  async function call(url: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      if (token === undefined && o.auth.kind !== "none") token = await signIn();
      const headers = new Headers(init.headers);
      if (token) headers.set("authorization", `Bearer ${token}`);
      const r = await raw(url, { ...init, headers });
      if (r.status === 401 && attempt === 0 && o.auth.kind === "login") {
        token = undefined;
        continue;
      }
      return r;
    }
  }

  async function getDoc(remoteId: string): Promise<{ doc: Record<string, unknown>; etag: string } | undefined> {
    const r = await call(`${col}/${encodeURIComponent(remoteId)}`);
    if (r.status === 404) return undefined;
    if (!r.ok) throw await refusal(r, "the document could not be read");
    return { doc: (await r.json()) as Record<string, unknown>, etag: r.headers.get("etag") ?? "*" };
  }

  return {
    key: `starbase:${base}|${name}`,

    async list() {
      const out: RemoteDoc[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < maxPages; page++) {
        const q = new URLSearchParams({ limit: String(pageSize) });
        if (cursor) q.set("cursor", cursor);
        const r = await call(`${col}?${q}`);
        if (!r.ok) throw await refusal(r, `the collection "${name}" could not be listed`);
        const j = (await r.json()) as { items?: Record<string, unknown>[]; nextCursor?: string | null };
        for (const d of j.items ?? []) {
          const doc = decodeDoc(d, serverFields);
          if (doc) out.push(doc);
        }
        cursor = j.nextCursor ?? null;
        if (!cursor) return out;
      }
      throw new RemoteError(`the collection "${name}" has more than ${maxPages} pages; raise the page bound`, undefined, "too_many_pages");
    },

    async put(doc, expect) {
      if (expect.rev === undefined) {
        const r = await call(col, {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": `${doc.uid}:${doc.rev}` },
          body: JSON.stringify(encodeDoc(doc)),
        });
        if (r.status === 409) throw new RemoteConflictError(`"${doc.uid}" already exists on the server`);
        if (!r.ok) throw await refusal(r, "the document was not created");
        return decodeDoc((await r.json()) as Record<string, unknown>, serverFields) ?? { ...doc };
      }
      if (!expect.remoteId) throw new RemoteError("an update needs the server id of the document", undefined, "bad_args");
      const cur = await getDoc(expect.remoteId);
      const now = cur && decodeDoc(cur.doc, serverFields);
      if (!cur || !now) throw new RemoteConflictError(`"${doc.uid}" is gone from the server`);
      if (now.rev !== expect.rev) throw new RemoteConflictError(`"${doc.uid}" changed on the server`, now);
      // Fields the server has that the new version leaves out are cleared, so both sides hold the same values.
      const skip = new Set([...BOOK, ...serverFields]);
      const keep = new Set(Object.keys(encodeDoc(doc)));
      const clear = doc.deleted ? [] : Object.keys(cur.doc).filter((k) => !skip.has(k) && !keep.has(k) && cur.doc[k] !== null);
      const body = doc.deleted ? { rev: doc.rev, parent_rev: doc.parentRev ?? null, deleted: true, client_updated_at: doc.updatedAt } : encodeDoc(doc, clear);
      const r = await call(`${col}/${encodeURIComponent(expect.remoteId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "if-match": cur.etag },
        body: JSON.stringify(body),
      });
      if (r.status === 412) {
        const again = await getDoc(expect.remoteId);
        throw new RemoteConflictError(`"${doc.uid}" changed on the server`, again && decodeDoc(again.doc, serverFields));
      }
      if (!r.ok) throw await refusal(r, "the document was not saved");
      const saved = decodeDoc((await r.json()) as Record<string, unknown>, serverFields);
      return saved ?? { ...doc, remoteId: expect.remoteId };
    },

    async test(): Promise<TestResult> {
      try {
        token = undefined;
        const r = await call(`${col}?limit=1`);
        if (r.status === 401) return { ok: false, message: "The server refused the sign-in (401). Check the credentials." };
        if (r.status === 403) return { ok: false, message: `Signed in, but not allowed to list "${name}" (403).` };
        if (r.status === 404) return { ok: false, message: `No collection "${name}" at ${base} (404). Check the url (with its prefix, e.g. /api) and the name.` };
        if (!r.ok) return { ok: false, message: (await refusal(r, "the server refused")).message };
        const j = (await r.json()) as { items?: unknown[] };
        if (!Array.isArray(j.items)) return { ok: false, message: "The server answered, but not with a collection list." };
        return { ok: true, message: `Connected: "${name}" answered${j.items.length ? "" : " (empty)"}.`, count: j.items.length };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    },
  };
}

async function refusal(r: Response, doing: string): Promise<RemoteError> {
  let code: string | undefined;
  let text = "";
  try {
    const j = (await r.json()) as { error?: string; message?: string; field?: string };
    code = j.error;
    text = [j.message, j.field && `(${j.field})`].filter(Boolean).join(" ");
  } catch {
    /* not JSON */
  }
  return new RemoteError(`${doing}: ${r.status}${code ? ` ${code}` : ""}${text ? `: ${text}` : ""}`, r.status, code);
}
