// SPDX-License-Identifier: Apache-2.0
// Field kinds registered through the SDK's own extension point (`kinds={...}`, `checksOf`, `rulesOf`), so the
// SDK is used as it is: `richtext` (a Lexical WYSIWYG editor, richtext/), `markdown` (rendered safely, markdown.ts), `tags` (a list of labels) and `url` (an http(s)
// address, e.g. an image). Candidates for the SDK's built-in kinds (GAPS.md #4, #5, #8).
import { BUILTIN_KINDS, type FieldCheck, type FieldDisplayProps, type FieldInputProps, type FieldKind, type OptionRule } from "@battalion/crud";
import { renderMarkdown } from "./markdown";
import { richtextKind } from "./richtext/kind";

const label = (d: { label?: string; name: string }) => d.label ?? d.name;
const Empty = () => <span className="bcrud-empty">—</span>;
function aria({ def, id, error }: FieldInputProps) {
  return {
    id, name: def.name, required: def.required, "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : def.hint ? `${id}-hint` : undefined,
  } as const;
}
function count(f: Record<string, unknown>, key: string, p: string, problems: { path: string; message: string }[]) {
  const v = f[key];
  if (v !== undefined && (typeof v !== "number" || !Number.isInteger(v) || v < 1)) problems.push({ path: `${p}.${key}`, message: `${key} must be a whole number of 1 or more` });
}

// ---- markdown: the multiline check and input, a rendered display ----

const multiline = BUILTIN_KINDS.multiline!;
export function MarkdownDisplay({ value }: FieldDisplayProps) {
  if (typeof value !== "string" || value === "") return <Empty />;
  return <div className="bcrud-markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(value) }} />;
}
export const markdownKind: FieldKind = { check: multiline.check, Input: multiline.Input, Display: MarkdownDisplay, options: multiline.options };

// ---- tags ----

export const tagsCheck: FieldCheck = {
  check(def, raw) {
    if (raw === undefined || raw === null || raw === "") return {};
    const list = typeof raw === "string" ? raw.split(",") : Array.isArray(raw) ? raw : undefined;
    if (!list || list.some((t) => typeof t !== "string")) return { error: `${label(def)} must be a list of labels` };
    const out: string[] = [];
    const seen = new Set<string>();
    const maxLength = def.maxLength as number | undefined;
    for (const t of list as string[]) {
      const v = t.replace(/[\r\n]+/g, " ").trim();
      if (v === "" || seen.has(v.toLowerCase())) continue;
      if (maxLength !== undefined && v.length > maxLength) return { error: `${label(def)}: "${v}" takes more than ${maxLength} characters` };
      seen.add(v.toLowerCase());
      out.push(v);
    }
    if (!out.length) return {};
    const maxItems = def.maxItems as number | undefined;
    if (maxItems !== undefined && out.length > maxItems) return { error: `${label(def)} takes at most ${maxItems} labels` };
    return { value: out };
  },
};
export function TagsInput(p: FieldInputProps) {
  const v = Array.isArray(p.value) ? p.value.join(", ") : typeof p.value === "string" ? p.value : "";
  return <input {...aria(p)} className="bcrud-input" type="text" placeholder="label, another label" disabled={p.disabled} value={v} onChange={(e) => p.onChange(e.target.value)} />;
}
export function TagsDisplay({ value }: FieldDisplayProps) {
  if (!Array.isArray(value) || !value.length) return <Empty />;
  return <span className="bcrud-tags">{value.map((t) => <span key={String(t)} className="bcrud-tag">{String(t)}</span>)}</span>;
}
const tagsOptions: OptionRule = (f, p, problems) => (count(f, "maxItems", p, problems), count(f, "maxLength", p, problems));
export const tagsKind: FieldKind = { check: tagsCheck, Input: TagsInput, Display: TagsDisplay, options: tagsOptions };

// ---- url ----

const URL_RE = /^https?:\/\/[^\s/$.?#][^\s]*$/i;
export const urlCheck: FieldCheck = {
  check(def, raw) {
    if (raw === undefined || raw === null) return {};
    if (typeof raw !== "string") return { error: `${label(def)} must be text` };
    const v = raw.trim();
    if (!v) return {};
    return URL_RE.test(v) ? { value: v } : { error: `${label(def)} must be a web address (http:// or https://)` };
  },
};
export function UrlInput(p: FieldInputProps) {
  return <input {...aria(p)} className="bcrud-input" type="url" placeholder="https://" disabled={p.disabled} value={typeof p.value === "string" ? p.value : ""} onChange={(e) => p.onChange(e.target.value)} />;
}
export function UrlDisplay({ value }: FieldDisplayProps) {
  return typeof value === "string" && value ? <a href={value} rel="noopener noreferrer">{value}</a> : <Empty />;
}
export const urlKind: FieldKind = { check: urlCheck, Input: UrlInput, Display: UrlDisplay };

/** The kinds of this module, for `kinds={EXT_KINDS}` and `checksOf({...BUILTIN_KINDS, ...EXT_KINDS})`. */
export const EXT_KINDS: Readonly<Record<string, FieldKind>> = { markdown: markdownKind, richtext: richtextKind, tags: tagsKind, url: urlKind };
