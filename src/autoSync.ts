// SPDX-License-Identifier: Apache-2.0
// BLOG-SYNC-2: the sync runs by itself on the OS's scheduled wake (`schedule.every`, OS-GAP-NET-1) and when the network
// changes, with the active connection. A background run never opens an OS sheet (no keystore unlock, no origin prompt): it
// fails and says why on the Sync page. It never overwrites a post changed on both sides (the engine's rule): those wait for
// the person in the conflict list.
import type { Bos } from "@battalionos/app-api";
import { ACTIVE_KEY, loadConnections, remoteOf, syncOnce } from "./ext/sync";
import type { BlogSync } from "./sync";

/** Minutes between automatic syncs (0 = off), in the app's store. */
export const AUTO_KEY = "sync.autoMinutes";
/** The last automatic run, in the app's store. */
export const LAST_AUTO_KEY = "sync.lastAuto";
/** The schedule's name at the OS. */
export const WAKE_NAME = "blog-sync";
/** The choices on the Sync page; the OS refuses an interval under its `schedule.minMinutes` (5 by default). */
export const AUTO_CHOICES = [0, 1, 5, 15, 60] as const;

export interface AutoResult {
  at: string;
  why: "schedule" | "network";
  ok: boolean;
  pushed: number;
  pulled: number;
  conflicts: number;
  error?: string;
}

/** Turn the automatic sync on (every `minutes`) or off (0), at the OS and in the app's store. */
export async function setAutoMinutes(bos: Bos, sync: BlogSync, minutes: number): Promise<void> {
  if (minutes > 0) await bos.schedule.every(minutes, WAKE_NAME);
  else await bos.schedule.cancel(WAKE_NAME);
  await sync.settings.set(AUTO_KEY, minutes);
}

export async function autoMinutes(sync: BlogSync): Promise<number> {
  const m = await sync.settings.get<number>(AUTO_KEY);
  return typeof m === "number" && m > 0 ? m : 0;
}

/** One background run with the active connection; its result is kept (LAST_AUTO_KEY) and returned. */
export async function backgroundSync(sync: BlogSync, why: AutoResult["why"], now = () => new Date()): Promise<AutoResult> {
  const base = { at: now().toISOString(), why, pushed: 0, pulled: 0, conflicts: 0 };
  let res: AutoResult;
  try {
    const [list, id] = await Promise.all([loadConnections(sync.settings), sync.settings.get<string>(ACTIVE_KEY)]);
    const conn = list.find((c) => c.id === id);
    if (!conn) {
      res = { ...base, ok: false, error: "no active connection" };
    } else {
      const r = await syncOnce(sync.local, remoteOf(conn, sync.quietSecrets, sync.quietFetch));
      res = { ...base, ok: r.errors.length === 0, pushed: r.pushed.length + r.deletedRemote.length, pulled: r.pulled.length + r.deletedLocal.length, conflicts: r.conflicts.length, ...(r.errors.length ? { error: r.errors.map((e) => e.message).join("; ") } : {}) };
    }
  } catch (e) {
    res = { ...base, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  await sync.settings.set(LAST_AUTO_KEY, res).catch(() => {});
  return res;
}

/** Listen for the OS's wake and the network change; set the schedule again (it lives while the OS runs). Returns the stop. */
export function startAutoSync(bos: Bos, sync: BlogSync, done: (r: AutoResult) => void): () => void {
  if (!sync.offers.schedule) return () => {};
  let running = false;
  const run = async (why: AutoResult["why"]) => {
    if (running) return;
    running = true;
    try {
      done(await backgroundSync(sync, why));
    } finally {
      running = false;
    }
  };
  void autoMinutes(sync).then((m) => (m > 0 ? bos.schedule.every(m, WAKE_NAME) : undefined)).catch(() => {});
  const offWake = bos.schedule.onWake((name) => {
    if (name === WAKE_NAME) void run("schedule");
  });
  const offNet = sync.offers.net
    ? bos.net.onNetworkChange(() => {
        void autoMinutes(sync).then((m) => (m > 0 ? run("network") : undefined));
      })
    : () => {};
  return () => {
    offWake();
    offNet();
  };
}
