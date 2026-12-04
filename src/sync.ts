// SPDX-License-Identifier: Apache-2.0
// The Blog's side of collection sync (BLOG-SYNC-1): which stores the generic sync in src/ext/sync works on, and the two
// blog rules it needs (how "Keep both" names the local copy; the field order of the diff). Everything else is generic.
// BLOG-SYNC-2: under a BattalionOS that offers them (OS-GAP-NET-1), secrets live in the OS keystore, server calls go through
// the OS (`net.fetch`, origins the person allowed), and the sync also runs on the OS's scheduled wake (autoSync.ts).
import type { RecordStore } from "@battalion/crud";
import type { Bos } from "@battalionos/app-api";
import {
  appStoreSecrets, keystoreSecrets, memoryMeta, osFetch, recordLocalStore,
  type LocalStore, type MetaStore, type OsOffers, type SecretStore, type Values,
} from "./ext/sync";

/** Revisions kept per post (the head included). The app's own store is 1 MiB, so history is bounded. */
export const SYNC_MAX_REVISIONS = 20;

/** The diff shows the post's fields in the order of the editor. */
export const POST_FIELD_ORDER = ["title", "slug", "slugLocked", "excerpt", "body", "status", "publishedAt", "author", "tags", "cover"];

const SLUG_MAX = 80;

/** What the OS prompts say. */
export const CONNECT_REASON = "to sync your blog posts with this server";
export const UNLOCK_REASON = "to use the password or token of your blog's server connection";

/** "Keep both": the local version becomes a new post beside the server's. Its title says so; its slug gets a suffix so
 *  the unique-slug rule holds; it starts as a draft so a copy is never published by surprise. */
export function blogCopy(values: Values): Values {
  const title = `${String(values.title ?? "Untitled")} (local copy)`;
  const slugBase = typeof values.slug === "string" && values.slug ? values.slug : "post";
  const suffix = "-local-copy";
  const slug = slugBase.slice(0, SLUG_MAX - suffix.length).replace(/-+$/, "") + suffix;
  return { ...values, title, slug, slugLocked: true, status: "draft" };
}

export interface BlogSync {
  local: LocalStore;
  settings: MetaStore;
  /** For a person-started action: may ask to unlock the keystore. */
  secrets: SecretStore;
  /** For a background run: never opens an OS sheet. */
  quietSecrets: SecretStore;
  /** For a person-started action: the OS fetch (may show the origin prompt), or undefined = the page's own fetch. */
  fetch?: typeof fetch;
  /** For a background run: the OS fetch that never prompts. */
  quietFetch?: typeof fetch;
  /** What the OS offers this page (all false outside BattalionOS). */
  offers: OsOffers;
}

const NONE: OsOffers = { keystore: false, net: false, schedule: false };

/** The sync's stores: posts as they are (the unguarded record store, so a pulled post is written as the server has it),
 *  the bookkeeping and the settings in the OS's per-app store (memory without an OS). `offers` (osOffers) picks the OS
 *  keystore and the OS fetch when the OS gives them; else the app's own store and the page's fetch (the dev proxy, dev only). */
export function makeSync(bos: Bos | undefined, posts: RecordStore, offers: OsOffers = NONE): BlogSync {
  const settings: MetaStore = bos ? bos.store : memoryMeta();
  const legacy = appStoreSecrets(settings);
  const ks = bos && offers.keystore ? bos.keystore : undefined;
  const net = bos && offers.net ? bos.net : undefined;
  return {
    local: recordLocalStore(posts, settings, { maxRevisions: SYNC_MAX_REVISIONS }),
    settings,
    secrets: ks ? keystoreSecrets(ks, { reason: UNLOCK_REASON, legacy }) : legacy,
    quietSecrets: ks ? keystoreSecrets(ks, { prompt: false, legacy }) : legacy,
    fetch: net ? osFetch(net, { reason: CONNECT_REASON }) : undefined,
    quietFetch: net ? osFetch(net, { ask: false }) : undefined,
    offers,
  };
}
