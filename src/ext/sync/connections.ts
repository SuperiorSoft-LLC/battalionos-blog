// SPDX-License-Identifier: Apache-2.0
// Server connections: kept in the app's settings (a MetaStore key), their secrets apart in a SecretStore. The OS
// keystore (`keystore.*`) is served to an app's process part only, not to a page (DESIGN.md "OS gaps found" 1), so the
// SecretStore a page has today is the app's own private store; a keystore adapter drops in behind the same interface.
import type { MetaStore } from "./local";
import { cleanUrl, starbaseCollection, type StarbaseAuth } from "./starbase";
import type { RemoteCollection } from "./types";

export interface Connection {
  id: string;
  name: string;
  /** The server's API base with its route prefix (`https://cms.example/api`). */
  url: string;
  /** The collection name (default `posts`). */
  collection: string;
  auth: StarbaseAuth;
}

/** Where secrets live. `where` says it in words for the settings page. */
export interface SecretStore {
  readonly where: string;
  /** True when the store encrypts at rest (an OS keystore). */
  readonly secure: boolean;
  get(id: string): Promise<string | undefined>;
  set(id: string, secret: string): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Secrets in the app's own key/value store, private to the app (not encrypted). */
export function appStoreSecrets(store: MetaStore, prefix = "sync.secret."): SecretStore {
  return {
    where: "the app's private store (the OS keystore is not reachable from an app page yet)",
    secure: false,
    get: (id) => store.get<string>(prefix + id).then((v) => (typeof v === "string" ? v : undefined)),
    set: (id, s) => store.set(prefix + id, s),
    remove: async (id) => {
      await store.delete(prefix + id);
    },
  };
}

export const CONNECTIONS_KEY = "sync.connections";
export const ACTIVE_KEY = "sync.active";

export async function loadConnections(store: MetaStore): Promise<Connection[]> {
  const v = await store.get<unknown>(CONNECTIONS_KEY);
  return Array.isArray(v) ? v.filter(isConnection) : [];
}

export const saveConnections = (store: MetaStore, list: readonly Connection[]) => store.set(CONNECTIONS_KEY, list);

function isConnection(c: unknown): c is Connection {
  const x = c as Connection | null;
  return !!x && typeof x.id === "string" && typeof x.url === "string" && typeof x.collection === "string" && !!x.auth && typeof x.auth.kind === "string";
}

/** What is wrong with a connection the person typed, by field; empty when it is fine. */
export function connectionProblems(c: Partial<Connection>): Record<string, string> {
  const p: Record<string, string> = {};
  if (!c.name?.trim()) p.name = "Give the connection a name";
  try {
    cleanUrl(c.url ?? "");
  } catch (e) {
    p.url = "The url is http:// or https:// and a host, with the API prefix (e.g. https://cms.example/api)";
  }
  if (!/^[a-z][a-z0-9_-]{0,62}$/.test(c.collection ?? "")) p.collection = "A collection name: lowercase letters, digits, - and _";
  if (c.auth?.kind === "login") {
    if (!/^[a-z][a-z0-9_-]{0,62}$/.test(c.auth.authCollection ?? "")) p.authCollection = "The collection people sign in to (e.g. people)";
    if (!c.auth.identifier?.trim()) p.identifier = "The sign-in name (e.g. an email)";
  }
  return p;
}

/** The RemoteCollection of a connection. `fetch` for tests. */
export function remoteOf(c: Connection, secrets: SecretStore, fetchImpl?: typeof fetch): RemoteCollection {
  return starbaseCollection({ url: c.url, collection: c.collection, auth: c.auth, secret: () => secrets.get(c.id), fetch: fetchImpl });
}
