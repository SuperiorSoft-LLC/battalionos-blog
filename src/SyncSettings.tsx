// SPDX-License-Identifier: Apache-2.0
// Settings: the server connections the Blog syncs with (BLOG-SYNC-1). Each is a StarbaseCMS url, a collection (default
// `posts`) and how to sign in; the secret (token or password) is kept apart in the SecretStore. One is the active
// connection of this blog. "Test connection" lists one page of the collection.
import { cloneElement, useEffect, useId, useState, type ReactElement } from "react";
import {
  ACTIVE_KEY, connectionProblems, loadConnections, remoteOf, saveConnections,
  type Connection, type MetaStore, type SecretStore, type TestResult,
} from "./ext/sync";
import { Icon } from "./ui";

const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const blank = (): Connection => ({ id: newId(), name: "", url: "", collection: "posts", auth: { kind: "login", authCollection: "people", identifier: "" } });

export function SyncSettings({ settings, secrets, fetchImpl, forgetOrigin, onChanged }: {
  settings: MetaStore; secrets: SecretStore;
  /** BLOG-SYNC-2: the OS fetch (its first request to a server asks the person), or undefined = the page's own fetch. */
  fetchImpl?: typeof fetch;
  /** BLOG-SYNC-2: drop the OS grant of a removed connection's server (when no other connection uses it). */
  forgetOrigin?(url: string): Promise<unknown>;
  onChanged?(): void;
}) {
  const [list, setList] = useState<Connection[]>();
  const [active, setActive] = useState<string>();
  const [editing, setEditing] = useState<Connection>();
  const [failed, setFailed] = useState<string>();

  useEffect(() => {
    let live = true;
    Promise.all([loadConnections(settings), settings.get<string>(ACTIVE_KEY)])
      .then(([l, a]) => live && (setList(l), setActive(typeof a === "string" ? a : undefined)))
      .catch((e: Error) => live && setFailed(e.message));
    return () => {
      live = false;
    };
  }, [settings]);

  const persist = async (next: Connection[], nextActive = active) => {
    await saveConnections(settings, next);
    await settings.set(ACTIVE_KEY, nextActive ?? null);
    setList(next);
    setActive(nextActive);
    onChanged?.();
  };
  const choose = (id: string) => persist(list ?? [], id).catch((e: Error) => setFailed(e.message));
  const remove = async (c: Connection) => {
    await secrets.remove(c.id);
    const origin = (u: string) => { try { return new URL(u).origin; } catch { return u; } };
    if (forgetOrigin && !(list ?? []).some((x) => x.id !== c.id && origin(x.url) === origin(c.url))) await forgetOrigin(c.url).catch(() => {});
    await persist((list ?? []).filter((x) => x.id !== c.id), active === c.id ? undefined : active);
    setEditing(undefined);
  };
  const save = async (c: Connection, secret: string | undefined) => {
    if (secret) await secrets.set(c.id, secret);
    const next = (list ?? []).some((x) => x.id === c.id) ? list!.map((x) => (x.id === c.id ? c : x)) : [...(list ?? []), c];
    await persist(next, active ?? c.id);
    setEditing(undefined);
  };

  return (
    <div className="bcrud-card blog-settings-card" aria-label="Server connections">
      <header className="blog-settings-head">
        <span className="bl-modal-icon" data-tone="brand"><Icon name="sync" /></span>
        <div>
          <h2 className="bcrud-title">Server connections</h2>
          <p className="bcrud-muted">Where the blog's posts sync to: a StarbaseCMS collection. Your posts stay here as the safe copy; the active connection is the one Sync uses.</p>
        </div>
      </header>
      {failed && <p className="bcrud-banner" role="alert">{failed}</p>}
      {list && list.length === 0 && !editing && <p className="bcrud-muted">No connection yet.</p>}
      {list && list.length > 0 && (
        <div className="blog-settings-options" role="radiogroup" aria-label="Active connection">
          {list.map((c) => (
            <div key={c.id} className="blog-settings-option bl-conn" data-on={c.id === active ? "true" : undefined}>
              <input type="radio" name="sync-active" aria-label={`Use ${c.name}`} checked={c.id === active} onChange={() => void choose(c.id)} />
              <span className="blog-settings-option-text">
                <strong>{c.name}{c.id === active && <span className="bl-chip blog-settings-default">Active</span>}</strong>
                <span className="bcrud-muted bl-conn-where">{c.url} · {c.collection}</span>
              </span>
              <button type="button" className="bcrud-button bl-btn-icon" onClick={() => setEditing(c)}><Icon name="edit" size={16} />Edit</button>
            </div>
          ))}
        </div>
      )}
      {editing ? (
        <ConnectionForm key={editing.id} value={editing} secrets={secrets} fetchImpl={fetchImpl} onSave={save} onCancel={() => setEditing(undefined)}
          onDelete={list?.some((x) => x.id === editing.id) ? () => void remove(editing).catch((e: Error) => setFailed(e.message)) : undefined} />
      ) : (
        <div className="bcrud-actions">
          <button type="button" className="bcrud-button bcrud-primary bl-btn-icon" onClick={() => setEditing(blank())} disabled={!list}><Icon name="plus" size={16} />Add a connection</button>
        </div>
      )}
      <p className="bcrud-muted bl-conn-note"><Icon name="info" size={14} /> Passwords and tokens are kept in {secrets.where}.</p>
    </div>
  );
}

function ConnectionForm({ value, secrets, fetchImpl, onSave, onCancel, onDelete }: {
  value: Connection; secrets: SecretStore; fetchImpl?: typeof fetch; onSave(c: Connection, secret: string | undefined): Promise<void>; onCancel(): void; onDelete?(): void;
}) {
  const [c, setC] = useState<Connection>(value);
  const [secret, setSecret] = useState("");
  const [hasSecret, setHasSecret] = useState(false);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [test, setTest] = useState<TestResult & { running?: boolean }>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    void secrets.get(value.id).then((s) => setHasSecret(!!s));
  }, [secrets, value.id]);

  const set = (patch: Partial<Connection>) => setC((x) => ({ ...x, ...patch }));
  const setAuth = (kind: Connection["auth"]["kind"]) =>
    set({ auth: kind === "login" ? { kind, authCollection: c.auth.kind === "login" ? c.auth.authCollection : "people", identifier: c.auth.kind === "login" ? c.auth.identifier : "" } : { kind } });

  /** A store with the typed secret on top of the saved one, so Test works before Save. */
  const trial: SecretStore = { ...secrets, get: async (id) => secret || (await secrets.get(id)) };
  const runTest = async () => {
    const p = connectionProblems(c);
    setProblems(p);
    if (Object.keys(p).length) return;
    setTest({ ok: false, message: "Testing…", running: true });
    setTest(await remoteOf(c, trial, fetchImpl).test());
  };
  const submit = async () => {
    const p = connectionProblems(c);
    setProblems(p);
    if (Object.keys(p).length) return;
    setSaving(true);
    try {
      await onSave({ ...c, name: c.name.trim(), url: c.url.trim() }, secret || undefined);
    } catch (e) {
      setFailed((e as Error).message);
      setSaving(false);
    }
  };
  const secretLabel = c.auth.kind === "token" ? "Token" : "Password";

  return (
    <form className="bl-conn-form" aria-label="Connection" onSubmit={(e) => (e.preventDefault(), void submit())}>
      <Field label="Name" error={problems.name}>
        <input className="bcrud-input" value={c.name} onChange={(e) => set({ name: e.target.value })} placeholder="My CMS" />
      </Field>
      <Field label="Server url" error={problems.url} hint="The StarbaseCMS API address with its prefix, e.g. https://cms.example.com/api">
        <input className="bcrud-input" type="url" value={c.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://cms.example.com/api" />
      </Field>
      <Field label="Collection" error={problems.collection}>
        <input className="bcrud-input" value={c.collection} onChange={(e) => set({ collection: e.target.value })} placeholder="posts" />
      </Field>
      <Field label="Sign in">
        <select className="bcrud-input bl-select" value={c.auth.kind} onChange={(e) => setAuth(e.target.value as Connection["auth"]["kind"])}>
          <option value="login">With an account</option>
          <option value="token">With a token</option>
          <option value="none">No sign-in</option>
        </select>
      </Field>
      {c.auth.kind === "login" && (
        <>
          <Field label="Account collection" error={problems.authCollection} hint="The collection people sign in to on that server.">
            <input className="bcrud-input" value={c.auth.authCollection} onChange={(e) => set({ auth: { ...(c.auth as { kind: "login"; authCollection: string; identifier: string }), authCollection: e.target.value } })} />
          </Field>
          <Field label="Email or user name" error={problems.identifier}>
            <input className="bcrud-input" autoComplete="username" value={c.auth.identifier} onChange={(e) => set({ auth: { ...(c.auth as { kind: "login"; authCollection: string; identifier: string }), identifier: e.target.value } })} />
          </Field>
        </>
      )}
      {c.auth.kind !== "none" && (
        <Field label={secretLabel} hint={hasSecret ? `A ${secretLabel.toLowerCase()} is saved; leave this empty to keep it.` : undefined}>
          <input className="bcrud-input" type="password" autoComplete="current-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={hasSecret ? "••••••••" : ""} />
        </Field>
      )}
      {test && (
        <p className="bl-conn-test" role="status" data-ok={test.running ? undefined : String(test.ok)}>
          {!test.running && <Icon name={test.ok ? "check" : "x"} size={16} />}
          {test.message}
        </p>
      )}
      {failed && <p className="bcrud-banner" role="alert">{failed}</p>}
      <div className="bcrud-actions bl-conn-actions">
        <button type="submit" className="bcrud-button bcrud-primary" disabled={saving}>Save</button>
        <button type="button" className="bcrud-button" onClick={() => void runTest()} disabled={test?.running}>Test connection</button>
        <button type="button" className="bcrud-button" onClick={onCancel}>Cancel</button>
        {onDelete && <button type="button" className="bcrud-button bcrud-danger-outline bl-btn-icon bl-conn-delete" onClick={onDelete}><Icon name="trash" size={16} />Remove</button>}
      </div>
    </form>
  );
}

/** A labelled input: the label names it, the hint or the error describes it (aria-describedby), so its name stays short. */
function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactElement<{ id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }> }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="bcrud-field">
      <label className="bcrud-label" htmlFor={id}>{label}</label>
      {cloneElement(children, { id, "aria-describedby": note ? `${id}-note` : undefined, "aria-invalid": error ? true : undefined })}
      {note && <span id={`${id}-note`} className={error ? "bcrud-error-line" : "bcrud-muted bl-conn-hint"}>{note}</span>}
    </div>
  );
}
