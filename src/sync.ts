// SPDX-License-Identifier: Apache-2.0
// The Blog's side of collection sync (BLOG-SYNC-1): which stores the generic sync in src/ext/sync works on, and the two
// blog rules it needs (how "Keep both" names the local copy; the field order of the diff). Everything else is generic.
import type { RecordStore } from "@battalion/crud";
import type { Bos } from "@battalionos/app-api";
import { appStoreSecrets, memoryMeta, recordLocalStore, type LocalStore, type MetaStore, type SecretStore, type Values } from "./ext/sync";

/** Revisions kept per post (the head included). The app's own store is 1 MiB, so history is bounded. */
export const SYNC_MAX_REVISIONS = 20;

/** The diff shows the post's fields in the order of the editor. */
export const POST_FIELD_ORDER = ["title", "slug", "slugLocked", "excerpt", "body", "status", "publishedAt", "author", "tags", "cover"];

const SLUG_MAX = 80;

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
  secrets: SecretStore;
}

/** The sync's stores: posts as they are (the unguarded record store, so a pulled post is written as the server has it),
 *  the bookkeeping and the settings in the OS's per-app store (memory without an OS). */
export function makeSync(bos: Bos | undefined, posts: RecordStore): BlogSync {
  const settings: MetaStore = bos ? bos.store : memoryMeta();
  return {
    local: recordLocalStore(posts, settings, { maxRevisions: SYNC_MAX_REVISIONS }),
    settings,
    secrets: appStoreSecrets(settings),
  };
}
