// SPDX-License-Identifier: Apache-2.0
// The Sync page (BLOG-SYNC-1): sync the posts with the active connection, both ways; settle conflicts in a side-by-side
// picker (keep local / keep server / keep both / manual merge); a revision history per post; export and import of the
// local store. The rules are the generic engine's (src/ext/sync); this page only shows them.
import type { Bos } from "@battalionos/app-api";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ACTIVE_KEY, diffFields, loadConnections, remoteOf, resolveConflict, syncOnce,
  type Conflict, type Connection, type LocalStore, type RemoteCollection, type Resolution, type Revision, type SyncDoc, type SyncReport, type Values,
} from "./ext/sync";
import { RICH_FORMATS } from "./ext/richtext/formats";
import { blogCopy, POST_FIELD_ORDER, type BlogSync } from "./sync";
import { AUTO_CHOICES, autoMinutes, LAST_AUTO_KEY, setAutoMinutes, type AutoResult } from "./autoSync";
import { Icon, Modal } from "./ui";

const LABELS: Record<string, string> = {
  title: "Title", slug: "Slug", slugLocked: "Slug locked", excerpt: "Excerpt", body: "Body", status: "Status",
  publishedAt: "Published on", author: "Author", tags: "Tags", cover: "Cover image",
};
const label = (f: string) => LABELS[f] ?? f;

/** A field value in words for the diff. */
export function shown(v: unknown): string {
  if (v === undefined || v === null || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.map(String).join(", ") || "—";
  if (typeof v === "object") {
    const r = v as { format?: string; body?: unknown };
    const f = r.format ? RICH_FORMATS[r.format] : undefined;
    if (f) return f.toText(r.body) || "—";
    return JSON.stringify(v);
  }
  return String(v);
}

/** The format of a rich-text value (shown beside it: the same text in another format is a real difference). */
export function formatName(v: unknown): string | undefined {
  const f = v && typeof v === "object" ? (v as { format?: string }).format : undefined;
  if (!f) return undefined;
  return f === "lexical" ? "Rich text" : RICH_FORMATS[f]?.name ?? f;
}

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};
const titleOf = (d: { values: Values | null } | undefined) => (d?.values?.title ? String(d.values.title) : "Untitled");

export function SyncPage({ bos, sync, lastAuto, onPostsChanged, nameOf }: { bos: Bos | undefined; sync: BlogSync; lastAuto?: AutoResult; onPostsChanged(): void; nameOf?(id: string): string | undefined }) {
  const [conn, setConn] = useState<Connection | null>();
  const [heads, setHeads] = useState<SyncDoc[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [report, setReport] = useState<SyncReport>();
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [picking, setPicking] = useState<Conflict>();
  const [historyOf, setHistoryOf] = useState<SyncDoc>();

  const remote: RemoteCollection | undefined = useMemo(() => (conn ? remoteOf(conn, sync.secrets, sync.fetch) : undefined), [conn, sync.secrets, sync.fetch]);
  // BLOG-SYNC-2: the automatic sync (the OS's scheduled wake) and its last run.
  const [auto, setAuto] = useState<number>();
  const [autoFailed, setAutoFailed] = useState<string>();
  const [last, setLast] = useState<AutoResult>();
  useEffect(() => {
    let live = true;
    void autoMinutes(sync).then((m) => live && setAuto(m));
    void sync.settings.get<AutoResult>(LAST_AUTO_KEY).then((r) => live && r && typeof r === "object" && setLast(r)).catch(() => {});
    return () => {
      live = false;
    };
  }, [sync]);
  useEffect(() => {
    if (!lastAuto) return;
    setLast(lastAuto);
    void refresh().catch(() => {});
  }, [lastAuto]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseAuto = (m: number) => {
    if (!bos) return;
    setAutoFailed(undefined);
    setAutoMinutes(bos, sync, m).then(() => setAuto(m), (e: Error) => setAutoFailed(`The OS refused that interval: ${e.message}`));
  };

  const refresh = useCallback(async () => {
    setHeads(await sync.local.scan());
    setConflicts(remote ? await sync.local.conflicts(remote.key) : []);
  }, [sync, remote]);

  useEffect(() => {
    let live = true;
    Promise.all([loadConnections(sync.settings), sync.settings.get<string>(ACTIVE_KEY)])
      .then(([list, id]) => live && setConn(list.find((c) => c.id === id) ?? null))
      .catch((e: Error) => live && setFailed(e.message));
    return () => {
      live = false;
    };
  }, [sync.settings]);
  useEffect(() => {
    refresh().catch((e: Error) => setFailed(e.message));
  }, [refresh]);

  const run = async () => {
    if (!remote) return;
    setRunning(true);
    setFailed(undefined);
    setNotice(undefined);
    try {
      const r = await syncOnce(sync.local, remote);
      setReport(r);
      if (r.pulled.length || r.deletedLocal.length || r.converged.length) onPostsChanged();
    } catch (e) {
      setFailed(`Sync stopped: ${(e as Error).message}`);
    } finally {
      setRunning(false);
      await refresh().catch(() => {});
    }
  };

  const resolve = async (c: Conflict, how: Resolution) => {
    if (!remote) return;
    await resolveConflict(sync.local, remote, c.uid, how);
    setPicking(undefined);
    setNotice(`"${titleOf(c.local.values ? c.local : c.remote)}" is settled; both sides match.`);
    onPostsChanged();
    await refresh();
  };

  const doExport = async () => {
    setFailed(undefined);
    const bundle = await sync.local.exportAll();
    const text = JSON.stringify(bundle, null, 2);
    const name = `blog-export-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    if (bos?.backend === "os") {
      const folder = await bos.pickFolder("Export the blog to");
      if (!folder) return;
      await bos.fs.writeText(`${folder}/${name}`, text, { overwrite: false });
      setNotice(`Exported ${bundle.docs.length} posts to ${folder}/${name}.`);
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
    setNotice(`Exported ${bundle.docs.length} posts (${name}).`);
  };

  const importText = async (text: string) => {
    const r = await sync.local.importAll(JSON.parse(text));
    setNotice(`Imported ${r.imported} posts.`);
    onPostsChanged();
    await refresh();
  };
  const doImport = async () => {
    setFailed(undefined);
    if (bos?.backend === "os") {
      const path = await bos.pickFile("Import a blog export");
      if (path) await importText(await bos.fs.readText(path));
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.onchange = () => {
      const f = input.files?.[0];
      if (f) void f.text().then(importText).catch((e: Error) => setFailed(`Import failed: ${e.message}`));
    };
    input.click();
  };

  const live = heads.filter((h) => !h.deleted);
  const tombstones = heads.length - live.length;

  return (
    <section className="blog-settings blog-sync" aria-label="Sync">
      <div className="bcrud-card blog-settings-card">
        <header className="blog-settings-head">
          <span className="bl-modal-icon" data-tone="brand"><Icon name="sync" /></span>
          <div>
            <h2 className="bcrud-title">Sync</h2>
            <p className="bcrud-muted">
              {conn === undefined ? "Loading…" : conn ? <>With <strong>{conn.name}</strong> ({conn.url} · {conn.collection}).</> : "No active connection. Add one in Settings."}
            </p>
          </div>
        </header>
        <div className="bcrud-actions bl-sync-actions">
          <button type="button" className="bcrud-button bcrud-primary bl-btn-icon" onClick={() => void run()} disabled={!remote || running}>
            <Icon name="sync" size={16} />{running ? "Syncing…" : "Sync now"}
          </button>
          <button type="button" className="bcrud-button bl-btn-icon" onClick={() => void doExport().catch((e: Error) => setFailed(`Export failed: ${e.message}`))}><Icon name="download" size={16} />Export</button>
          <button type="button" className="bcrud-button bl-btn-icon" onClick={() => void doImport().catch((e: Error) => setFailed(`Import failed: ${e.message}`))}><Icon name="upload" size={16} />Import</button>
        </div>
        {failed && <p className="bcrud-banner" role="alert">{failed}</p>}
        {notice && <p className="bl-conn-test" role="status" data-ok="true"><Icon name="check" size={16} />{notice}</p>}
        {report && <ReportLine report={report} />}
        {sync.offers.schedule && (
          <div className="bl-sync-auto" aria-label="Automatic sync">
            <label className="bl-sync-auto-pick">
              <span>Sync automatically</span>
              <select className="bcrud-input bl-select" value={String(auto ?? 0)} onChange={(e) => chooseAuto(Number(e.target.value))} disabled={auto === undefined} aria-label="Sync automatically">
                {AUTO_CHOICES.map((m) => <option key={m} value={m}>{m === 0 ? "Off" : m === 1 ? "Every minute" : `Every ${m} minutes`}</option>)}
              </select>
            </label>
            <span className="bcrud-muted">BattalionOS wakes the blog for it; a post changed on both sides still waits for you.</span>
            {autoFailed && <p className="bcrud-banner" role="alert">{autoFailed}</p>}
            {last && <AutoLine r={last} />}
          </div>
        )}
      </div>

      {conflicts.length > 0 && (
        <div className="bcrud-card blog-settings-card bl-sync-conflicts" aria-label="Conflicts">
          <h3 className="bcrud-title">Changed on both sides ({conflicts.length})</h3>
          <p className="bcrud-muted">Nothing was overwritten. Pick which version each post keeps.</p>
          <ul className="bl-sync-list">
            {conflicts.map((c) => (
              <li key={c.uid}>
                <span><strong>{titleOf(c.local.values ? c.local : c.remote)}</strong><span className="bcrud-muted"> · here: {titleOf(c.local)}{c.local.deleted ? " (deleted)" : ""} · server: {titleOf(c.remote)}{c.remote.deleted ? " (deleted)" : ""}</span></span>
                <button type="button" className="bcrud-button bcrud-primary bl-btn-icon" onClick={() => setPicking(c)}><Icon name="split" size={16} />Compare and pick</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="bcrud-card blog-settings-card" aria-label="Posts and their revisions">
        <h3 className="bcrud-title">Posts here ({live.length}{tombstones ? `, ${tombstones} deleted` : ""})</h3>
        <ul className="bl-sync-list">
          {live.map((h) => (
            <li key={h.uid}>
              <span><strong>{titleOf(h)}</strong><span className="bcrud-muted bl-mono"> · rev {h.rev.slice(0, 10)}</span></span>
              <button type="button" className="bcrud-button bl-btn-icon" onClick={() => setHistoryOf(h)}><Icon name="history" size={16} />History</button>
            </li>
          ))}
        </ul>
      </div>

      {picking && <ConflictPicker conflict={picking} nameOf={nameOf} onPick={(how) => resolve(picking, how)} onClose={() => setPicking(undefined)} />}
      {historyOf && <HistoryDialog doc={historyOf} local={sync.local} onClose={() => setHistoryOf(undefined)} />}
    </section>
  );
}

function AutoLine({ r }: { r: AutoResult }) {
  const parts = [r.pushed && `${r.pushed} sent`, r.pulled && `${r.pulled} received`, r.conflicts && `${r.conflicts} to pick`].filter(Boolean);
  return (
    <p className="bl-sync-report" role="status" data-auto-ok={r.ok ? "true" : "false"}>
      <strong>Last automatic sync</strong> ({r.why === "network" ? "the network changed" : "scheduled"}, {when(r.at)}):{" "}
      {r.ok ? (parts.length ? parts.join(", ") : "everything was already in step") : `not done: ${r.error}`}.
    </p>
  );
}

function ReportLine({ report: r }: { report: SyncReport }) {
  const parts = [
    r.fullPush && "full push to an empty collection",
    r.pushed.length && `${r.pushed.length} sent`,
    r.pulled.length && `${r.pulled.length} received`,
    r.deletedRemote.length && `${r.deletedRemote.length} deletes sent`,
    r.deletedLocal.length && `${r.deletedLocal.length} deleted here`,
    r.converged.length && `${r.converged.length} already the same`,
    r.conflicts.length && `${r.conflicts.length} to pick`,
  ].filter(Boolean);
  return (
    <div className="bl-sync-report" role="status">
      <p><strong>Last sync:</strong> {parts.length ? parts.join(", ") : "everything was already in step"}.</p>
      {r.errors.length > 0 && (
        <ul className="bcrud-banner bl-sync-errors">
          {r.errors.map((e) => <li key={e.uid}>{e.uid}: {e.message}</li>)}
        </ul>
      )}
    </div>
  );
}

type Side = "local" | "remote";

/** Side by side: the fields of both versions, the changed ones marked. Manual merge picks each changed field's side. */
export function ConflictPicker({ conflict: c, onPick, onClose, nameOf }: {
  conflict: Conflict; onPick(how: Resolution): Promise<void>; onClose(): void; /** A person's name by id (the author field). */ nameOf?(id: string): string | undefined;
}) {
  const rows = useMemo(() => diffFields(c.local.values, c.remote.values, POST_FIELD_ORDER), [c]);
  const [manual, setManual] = useState(false);
  const [sides, setSides] = useState<Record<string, Side>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const pick = async (how: Resolution) => {
    setBusy(true);
    setFailed(undefined);
    try {
      await onPick(how);
    } catch (e) {
      setFailed(`${(e as Error).message}. Sync again, then pick again.`);
      setBusy(false);
    }
  };
  const merged = (): Values => {
    const out: Values = {};
    for (const r of rows) {
      const v = (sides[r.field] ?? "local") === "local" ? r.local : r.remote;
      if (v !== undefined) out[r.field] = v;
    }
    return out;
  };
  const changed = rows.filter((r) => !r.same).length;
  const bothDeleted = c.local.deleted || c.remote.deleted;

  return (
    <Modal title={`"${titleOf(c.local.values ? c.local : c.remote)}" changed on both sides`} sub={`${changed} field${changed === 1 ? "" : "s"} differ. Nothing has been overwritten.`} icon="split" wide onClose={onClose}>
      <div className="bl-diff" role="table" aria-label="Both versions side by side">
        <div className="bl-diff-row bl-diff-head" role="row">
          <span role="columnheader">Field</span>
          <span role="columnheader">Here (this device) · {when(c.local.updatedAt)}{c.local.deleted ? " · deleted" : ""}</span>
          <span role="columnheader">Server · {when(c.remote.updatedAt)}{c.remote.deleted ? " · deleted" : ""}</span>
        </div>
        {rows.map((r) => (
          <div key={r.field} className="bl-diff-row" role="row" data-changed={r.same ? undefined : "true"}>
            <span role="cell" className="bl-diff-field">{label(r.field)}</span>
            {(["local", "remote"] as const).map((side) => (
              <span key={side} role="cell" className="bl-diff-cell" data-picked={manual && !r.same && (sides[r.field] ?? "local") === side ? "true" : undefined}>
                {manual && !r.same && (
                  <input type="radio" name={`pick-${r.field}`} aria-label={`${label(r.field)} from ${side === "local" ? "here" : "the server"}`}
                    checked={(sides[r.field] ?? "local") === side} onChange={() => setSides((s) => ({ ...s, [r.field]: side }))} />
                )}
                <span className="bl-diff-value">
                  {(() => {
                    const v = side === "local" ? r.local : r.remote;
                    const fmt = r.field === "body" && typeof v === "string" ? "Markdown" : formatName(v);
                    return (
                      <>
                        {fmt && !r.same && <span className="bl-chip bl-diff-format">{fmt}</span>}
                        {(r.field === "author" && typeof v === "string" && nameOf?.(v)) || shown(v)}
                      </>
                    );
                  })()}
                </span>
              </span>
            ))}
          </div>
        ))}
      </div>
      {failed && <p className="bcrud-banner" role="alert">{failed}</p>}
      <div className="bcrud-actions bl-pick-actions">
        {manual ? (
          <>
            <button type="button" className="bcrud-button bcrud-primary" disabled={busy} onClick={() => void pick({ kind: "manual", values: merged() })}>Save the merge</button>
            <button type="button" className="bcrud-button" disabled={busy} onClick={() => setManual(false)}>Back</button>
          </>
        ) : (
          <>
            <button type="button" className="bcrud-button bcrud-primary" disabled={busy} onClick={() => void pick({ kind: "local" })}>Keep local</button>
            <button type="button" className="bcrud-button bcrud-primary" disabled={busy} onClick={() => void pick({ kind: "remote" })}>Keep server</button>
            <button type="button" className="bcrud-button" disabled={busy || bothDeleted} onClick={() => void pick({ kind: "both", copy: blogCopy })} title="The server's version keeps the post; yours becomes a new draft post">Keep both</button>
            <button type="button" className="bcrud-button" disabled={busy || bothDeleted} onClick={() => setManual(true)}>Manual merge</button>
          </>
        )}
      </div>
    </Modal>
  );
}

const ORIGIN: Record<Revision["origin"], string> = { local: "Edited here", remote: "From the server", merge: "Merge" };

export function HistoryDialog({ doc, local, onClose }: { doc: SyncDoc; local: LocalStore; onClose(): void }) {
  const [revs, setRevs] = useState<Revision[]>();
  useEffect(() => {
    let live = true;
    void local.history(doc.uid).then((r) => live && setRevs(r));
    return () => {
      live = false;
    };
  }, [local, doc.uid]);
  return (
    <Modal title={`History of "${titleOf(doc)}"`} sub="Newest first. Each version the sync has seen of this post." icon="history" wide onClose={onClose}>
      {!revs ? <p className="bcrud-muted">Loading…</p> : (
        <ol className="bl-history">
          {revs.map((r, i) => (
            <li key={`${i}-${r.rev}`} data-head={i === 0 ? "true" : undefined}>
              <span className="bl-history-top">
                <strong>{ORIGIN[r.origin]}{r.side ? " (kept beside, not current)" : ""}{i === 0 ? " · current" : ""}</strong>
                <span className="bcrud-muted">{when(r.at)}</span>
              </span>
              <span className="bcrud-muted bl-mono">rev {r.rev}{r.parentRev ? ` ← ${r.parentRev}` : ""}{r.mergedFrom ? ` + ${r.mergedFrom}` : ""}</span>
              <span>{r.deleted ? <em>Deleted</em> : <>{shown(r.values?.title)} · {shown(r.values?.status)}{r.values?.excerpt ? ` · ${shown(r.values.excerpt)}` : ""}</>}</span>
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
