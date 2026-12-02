// SPDX-License-Identifier: Apache-2.0
// The rich-text editor plugin contract: any editor (Lexical, a Markdown box, a future one) plugs into a `richtext`
// field through this, so an app or a user can swap it. Framework-free: a plugin mounts into a DOM element and hands
// values back; the host never knows how it draws. Generic on purpose (no app words): any collection field can use it,
// and it is the candidate for a `richText` field kind in a CMS.
//
// A stored value is an envelope: which editor last wrote it, in which format, and the body in that format. The
// rendering of a value depends only on its format (formats.ts), never on the editor.

/** A rich-text field value as stored. */
export interface RichTextValue {
  /** The id of the editor plugin that last wrote it. */
  editor: string;
  /** The body's format, e.g. "lexical" (editor state JSON `{root}`) or "markdown" (a string). */
  format: string;
  body: unknown;
  /** The value it was converted from, kept as it was so a conversion never loses anything. */
  original?: { format: string; body: unknown };
}

export interface MountOptions {
  /** The value to open (normalized), or undefined for an empty field. */
  value: RichTextValue | undefined;
  /** Every edit: the new value, written by this plugin (its own id as `editor`). */
  onChange(value: RichTextValue): void;
  theme: "light" | "dark";
  /** Store an image file and return its address; absent when the app has no upload path. */
  uploadImage?: (file: File) => Promise<string>;
  /** The id the field's label points at, its accessible name and hint/error wiring. */
  id: string;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}

export interface EditorHandle {
  /** The current value (undefined while nothing was written). */
  getValue(): RichTextValue | undefined;
  /** Later changes to the options that may change while mounted. */
  update?(opts: Partial<Pick<MountOptions, "disabled" | "invalid" | "describedBy" | "theme">>): void;
  destroy(): void;
}

export interface EditorPlugin {
  id: string;
  /** What a person picks in a setting. */
  name: string;
  description?: string;
  /** The formats it edits in place; the first is the one it writes. */
  formats: readonly string[];
  /**
   * Formats it can open by converting them to its own (on open, or behind a clear "convert" step it shows). A value in
   * a format that is in neither list is not given to this plugin: the host says so instead.
   */
  convertsFrom?: readonly string[];
  mount(el: HTMLElement, opts: MountOptions): EditorHandle | Promise<EditorHandle>;
}

/** Whether a plugin can open a value of `format`: in place, by converting it, or not at all. */
export function canOpen(plugin: EditorPlugin, format: string | undefined): "native" | "convert" | "no" {
  if (format === undefined || plugin.formats.includes(format)) return "native";
  return plugin.convertsFrom?.includes(format) ? "convert" : "no";
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The `{root}` editor state of Lexical (the shape Payload CMS stores). */
export function isLexicalState(v: unknown): v is { root: { type: "root"; children: unknown[] } } {
  return isObj(v) && isObj(v.root) && v.root.type === "root" && Array.isArray(v.root.children);
}

export function isRichTextValue(v: unknown): v is RichTextValue {
  return isObj(v) && typeof v.editor === "string" && v.editor !== "" && typeof v.format === "string" && v.format !== "" && "body" in v;
}

/**
 * Any value a rich-text field may hold, as an envelope: the envelope itself; a Markdown string (an older Markdown
 * field); a bare Lexical state `{root, markdown?}` (Blog 0.3.0). Anything else: undefined.
 */
export function normalizeRichText(v: unknown): RichTextValue | undefined {
  if (isRichTextValue(v)) return v;
  if (typeof v === "string") return v.trim() === "" ? undefined : { editor: "markdown", format: "markdown", body: v };
  if (isLexicalState(v)) {
    const md = (v as { markdown?: unknown }).markdown;
    const out: RichTextValue = { editor: "lexical", format: "lexical", body: { root: v.root } };
    if (typeof md === "string") out.original = { format: "markdown", body: md };
    return out;
  }
  return undefined;
}
