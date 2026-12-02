// SPDX-License-Identifier: Apache-2.0
// The `richtext` field kind, registered through the SDK's own extension point like the other ext kinds: the value is
// the Lexical editor state JSON (value.ts); the input is the WYSIWYG editor (Editor.tsx); the display is the safe HTML
// built from the JSON. An older value that is still a Markdown string stays valid: it is shown with the Markdown
// renderer and converted to JSON the first time the editor opens it (the Markdown is kept on the value).
import type { FieldCheck, FieldDisplayProps, FieldInputProps, FieldKind, OptionRule } from "@battalion/crud";
import { lazy, Suspense } from "react";
import { renderMarkdown } from "../markdown";
import { isRichValue, richIsEmpty, richToHtml } from "./value";

// The editor (Lexical) is its own chunk, loaded when a form first shows it: the reader never downloads it.
const RichTextEditor = lazy(() => import("./Editor").then((m) => ({ default: m.RichTextEditor })));

const label = (d: { label?: string; name: string }) => d.label ?? d.name;

export const richtextCheck: FieldCheck = {
  check(def, raw) {
    if (raw === undefined || raw === null || raw === "") return {};
    if (typeof raw === "string") {
      const v = raw.replace(/\u0000/g, "").trim();
      return v === "" ? {} : { value: v };
    }
    if (!isRichValue(raw)) return { error: `${label(def)} must be rich text` };
    if (richIsEmpty(raw)) return {};
    return { value: raw };
  },
};

export function RichTextInput({ def, id, value, onChange, error, disabled }: FieldInputProps) {
  return (
    <Suspense fallback={<div className="bl-rt bl-rt-loading" role="status">Loading the editor…</div>}>
    <RichTextEditor
      id={id}
      value={value}
      onChange={onChange}
      label={label(def)}
      placeholder={typeof def.placeholder === "string" ? def.placeholder : undefined}
      disabled={disabled}
      invalid={!!error}
      describedBy={error ? `${id}-error` : def.hint ? `${id}-hint` : undefined}
    />
    </Suspense>
  );
}

export function RichTextDisplay({ value }: FieldDisplayProps) {
  const html = isRichValue(value) ? richToHtml(value) : typeof value === "string" && value !== "" ? renderMarkdown(value) : "";
  if (!html) return <span className="bcrud-empty">—</span>;
  // Built by a whitelist renderer that escapes every text and filters every address (value.ts, markdown.ts).
  return <div className="bcrud-markdown bl-richtext" dangerouslySetInnerHTML={{ __html: html }} />;
}

const options: OptionRule = (f, p, problems) => {
  if (f.placeholder !== undefined && (typeof f.placeholder !== "string" || f.placeholder.trim() === ""))
    problems.push({ path: `${p}.placeholder`, message: "placeholder must be a non-empty string" });
};

export const richtextKind: FieldKind = { check: richtextCheck, Input: RichTextInput, Display: RichTextDisplay, options };
