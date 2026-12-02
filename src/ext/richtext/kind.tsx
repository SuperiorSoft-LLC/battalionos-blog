// SPDX-License-Identifier: Apache-2.0
// The `richtext` field kind, registered through the SDK's own extension point like the other ext kinds. Its value is a
// RichTextValue envelope ({editor, format, body}, contract.ts); the input is whichever editor plugin the app picks
// (registry.tsx); the display is the safe HTML of the body's format (formats.ts), whatever editor wrote it. Older values
// (a Markdown string, a bare Lexical state from Blog 0.3.0) stay valid and become an envelope on their next save.
import type { FieldCheck, FieldDisplayProps, FieldInputProps, FieldKind, OptionRule } from "@battalion/crud";
import { normalizeRichText } from "./contract";
import { RICH_FORMATS } from "./formats";
import { EditorHost, pickEditor, useRichTextEditors } from "./registry";

const label = (d: { label?: string; name: string }) => d.label ?? d.name;

export const richtextCheck: FieldCheck = {
  check(def, raw) {
    if (raw === undefined || raw === null || raw === "") return {};
    const v = normalizeRichText(raw);
    const format = v && RICH_FORMATS[v.format];
    if (!v || !format || !format.is(v.body)) return { error: `${label(def)} must be rich text` };
    if (format.isEmpty(v.body)) return {};
    if (typeof v.body === "string") return { value: { ...v, body: v.body.replace(/\u0000/g, "").trim() } };
    return { value: v };
  },
};

export function RichTextInput({ def, id, value, onChange, error, disabled }: FieldInputProps) {
  const cfg = useRichTextEditors();
  return (
    <EditorHost
      plugin={pickEditor(cfg, def)}
      id={id}
      value={normalizeRichText(value)}
      onChange={onChange}
      uploadImage={cfg.uploadImage}
      label={label(def)}
      placeholder={typeof def.placeholder === "string" ? def.placeholder : undefined}
      disabled={disabled}
      invalid={!!error}
      describedBy={error ? `${id}-error` : def.hint ? `${id}-hint` : undefined}
    />
  );
}

export function RichTextDisplay({ value }: FieldDisplayProps) {
  const v = normalizeRichText(value);
  const format = v && RICH_FORMATS[v.format];
  const html = v && format && format.is(v.body) ? format.toHtml(v.body) : "";
  if (!html) return <span className="bcrud-empty">—</span>;
  // Built by whitelist renderers that escape every text and filter every address (value.ts, markdown.ts).
  return <div className="bcrud-markdown bl-richtext" data-format={v!.format} dangerouslySetInnerHTML={{ __html: html }} />;
}

const options: OptionRule = (f, p, problems) => {
  for (const key of ["placeholder", "editor"])
    if (f[key] !== undefined && (typeof f[key] !== "string" || (f[key] as string).trim() === ""))
      problems.push({ path: `${p}.${key}`, message: `${key} must be a non-empty string` });
};

export const richtextKind: FieldKind = { check: richtextCheck, Input: RichTextInput, Display: RichTextDisplay, options };
