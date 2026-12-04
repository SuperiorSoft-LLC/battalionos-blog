// SPDX-License-Identifier: Apache-2.0
// Revisions: `<generation>-<hash>`. The generation is the parent's + 1; the hash is FNV-1a (64 bit as two 32-bit
// halves) of the canonical JSON of (values, deleted, parentRev). Deterministic and the same on every client; no crypto.
import type { Values } from "./types";

/** JSON with object keys sorted at every level, so equal values give equal text. `undefined` keys are dropped. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return "[" + v.map((x) => (x === undefined ? "null" : canonical(x))).join(",") + "]";
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonical(o[k])).join(",") + "}";
}

/** FNV-1a over the UTF-16 units of `s`, two 32-bit lanes with different offsets: 16 hex digits. */
export function hashText(s: string): string {
  let a = 0x811c9dc5;
  let b = 0xcbf29ce4;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c ^ (i & 0xff), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** The hash of a document's content only (values and deleted): two sides with equal content have equal hashes. */
export function contentHash(values: Values | null, deleted: boolean): string {
  return hashText(canonical({ d: deleted, v: deleted ? null : values }));
}

/** The generation of a rev (`3-ab..` -> 3); 0 for none or a malformed rev. */
export function revGen(rev: string | undefined): number {
  const m = rev ? /^(\d+)-/.exec(rev) : null;
  return m ? Number(m[1]) : 0;
}

/** The rev of a new version after `parentRev` (or after the larger of several parents, for a merge). */
export function nextRev(values: Values | null, deleted: boolean, parentRev: string | undefined, alsoAfter?: string): string {
  const gen = Math.max(revGen(parentRev), revGen(alsoAfter)) + 1;
  return `${gen}-${hashText(canonical({ d: deleted, p: parentRev ?? null, v: deleted ? null : values }))}`;
}

export const isRev = (s: unknown): s is string => typeof s === "string" && /^\d+-[0-9a-f]{16}$/.test(s);
