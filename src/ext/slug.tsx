// SPDX-License-Identifier: Apache-2.0
// The slug input of a form: made from the title and locked (read-only) by default; the lock button unlocks it to edit.
// Used through the SDK's `inputs={{ slug: SlugInput }}` seam; the lock is saved with the record as `slugLocked`.
// A record that already has a published or hand-written slug opens locked but is NOT re-derived (its address does not
// move when the title changes) until the person unlocks and re-locks it.
import { useCollection, type FieldInputProps } from "@battalion/crud";
import { useEffect, useRef } from "react";
import { Icon } from "../ui";
import { slugify } from "./rules";

const MAX = 80;

/** `base`, else `base-2`, `base-3`, … the first one no other record has (text ignores case). */
export function freeSlug(base: string, taken: (s: string) => boolean): string {
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const s = base.slice(0, MAX - suffix.length).replace(/-+$/, "") + suffix;
    if (!taken(s)) return s;
  }
}

/** What a person types while the slug is unlocked: lowercase, a-z 0-9 and single dashes. Trailing dashes stay until blur. */
const typing = (t: string) => t.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+/, "").slice(0, MAX);

export function SlugInput(p: FieldInputProps) {
  const { records } = useCollection();
  const values = p.values ?? {};
  const title = typeof values.title === "string" ? values.title : "";
  const value = typeof p.value === "string" ? p.value : "";
  const locked = values.slugLocked !== false;

  // Frozen: the record came with a slug that must not move (published, or not made from its title).
  const seen = useRef<{ id?: string; frozen: boolean } | undefined>(undefined);
  if (!seen.current || seen.current.id !== p.recordId)
    seen.current = { id: p.recordId, frozen: value !== "" && (values.status === "published" || value !== slugify(title)) };
  const frozen = seen.current.frozen;
  const following = locked && !frozen;

  const derived = slugify(title);
  useEffect(() => {
    if (!following) return;
    if (value !== derived) p.onChange(derived);
    if (values.slugLocked === undefined) p.setValue?.("slugLocked", true);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    if (locked) p.setValue?.("slugLocked", false);
    else {
      seen.current = { id: p.recordId, frozen: false };
      p.setValue?.("slugLocked", true);
      p.onChange(derived);
    }
  };

  const isTaken = (s: string) => records.some((r) => r.id !== p.recordId && String(r.slug ?? "").toLowerCase() === s.toLowerCase());
  const clash = value !== "" && isTaken(value);
  const suggestion = clash ? freeSlug(value, isTaken) : "";
  const label = locked ? "Unlock to edit the slug" : "Lock the slug to the title";
  const hint = locked ? "Made from the title. Unlock it to write your own." : "Your own address. Lock it to make it from the title again.";
  const describedBy = [`${p.id}-hint`, p.error ? `${p.id}-error` : undefined, clash ? `${p.id}-taken` : undefined, frozen ? `${p.id}-warn` : undefined].filter(Boolean).join(" ") || undefined;

  return (
    <div className="bl-slug">
      <div className="bl-slug-row">
        <input
          id={p.id} name={p.def.name} className="bcrud-input" type="text" value={value} readOnly={locked} maxLength={MAX}
          disabled={p.disabled} data-locked={locked} aria-invalid={p.error || clash ? true : undefined} aria-describedby={describedBy}
          onChange={(e) => p.onChange(typing(e.target.value))}
          onBlur={() => { if (!locked && value) { const s = slugify(value); if (s !== value) p.onChange(s); } }}
        />
        <button type="button" className="bcrud-button bl-slug-lock" aria-label={label} title={label} aria-pressed={!locked} disabled={p.disabled} onClick={toggle}>
          <Icon name={locked ? "lock" : "unlock"} size={18} />
        </button>
      </div>
      <p className="bcrud-hint" id={`${p.id}-hint`} data-testid="slug-hint">{hint}</p>
      {frozen && <p className="bcrud-hint" id={`${p.id}-warn`}>Changing the slug changes the post's address.</p>}
      {clash && (
        <p className="bcrud-error-line" id={`${p.id}-taken`} role="status" data-testid="slug-taken">
          “{value}” is already used. Try{" "}
          <button type="button" className="bcrud-button bcrud-inline" onClick={() => { p.setValue?.("slugLocked", false); p.onChange(suggestion); }}>{suggestion}</button>.
        </p>
      )}
    </div>
  );
}

/** The saved lock flag has no input of its own: the slug's lock button writes it. */
export function HiddenInput() { return null; }
