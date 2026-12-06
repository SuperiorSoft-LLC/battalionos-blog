// SPDX-License-Identifier: Apache-2.0
// A WYSIWYG rich-text input on Lexical (MIT), modelled on Payload CMS's admin editor: a toolbar (block type, bold,
// italic, underline, strikethrough, inline code, link, lists, quote, code block, rule, image, undo/redo), keyboard
// shortcuts, and Markdown shortcuts while typing. Its value is the editor state JSON (value.ts). An older Markdown
// value is converted when the editor opens, and the Markdown is kept on the value. Everything is bundled: no CDN, no
// inline script. The link and image forms open inline under the toolbar, not as a second dialog over the form.
import { $isCodeNode, $createCodeNode } from "@lexical/code-core";
import { $createLinkNode, $isLinkNode, $toggleLink } from "@lexical/link";
import {
  $isListNode, INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND, ListNode, REMOVE_LIST_COMMAND,
} from "@lexical/list";
import { $convertFromMarkdownString } from "@lexical/markdown";
import { LexicalComposer, type InitialConfigType } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { INSERT_HORIZONTAL_RULE_COMMAND } from "@lexical/react/LexicalHorizontalRuleNode";
import { HorizontalRulePlugin } from "@lexical/react/LexicalHorizontalRulePlugin";
import { LinkPlugin } from "@lexical/react/LexicalLinkPlugin";
import { ListPlugin } from "@lexical/react/LexicalListPlugin";
import { MarkdownShortcutPlugin } from "@lexical/react/LexicalMarkdownShortcutPlugin";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { $createHeadingNode, $createQuoteNode, $isHeadingNode, $isQuoteNode } from "@lexical/rich-text";
import { $setBlocksType } from "@lexical/selection";
import { $findMatchingParent, $getNearestNodeOfType, mergeRegister } from "@lexical/utils";
import {
  $createParagraphNode, $createTextNode, $getSelection, $insertNodes, $isRangeSelection, $isRootOrShadowRoot,
  $setSelection, CAN_REDO_COMMAND, CAN_UNDO_COMMAND, COMMAND_PRIORITY_LOW, FORMAT_TEXT_COMMAND, KEY_DOWN_COMMAND,
  REDO_COMMAND, UNDO_COMMAND, type BaseSelection, type EditorState, type LexicalEditor, type TextFormatType,
} from "lexical";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { safeUrl } from "../markdown";
import { $createImageNode, RICH_NODES, RICH_TRANSFORMERS } from "./nodes";
import type { RichTextValue } from "./contract";

/** Links made in the editor: never able to reach back into the page that opened them. */
export const LINK_REL = "noopener noreferrer";
const validUrl = (u: string) => safeUrl(u) !== undefined && u.trim() !== "";

const THEME: InitialConfigType["theme"] = {
  paragraph: "bl-rt-p",
  quote: "bl-rt-quote",
  heading: { h1: "bl-rt-h1", h2: "bl-rt-h2", h3: "bl-rt-h3", h4: "bl-rt-h4", h5: "bl-rt-h5", h6: "bl-rt-h6" },
  list: { ul: "bl-rt-ul", ol: "bl-rt-ol", listitem: "bl-rt-li", nested: { listitem: "bl-rt-li-nested" } },
  link: "bl-rt-link",
  code: "bl-rt-codeblock",
  hr: "bl-rt-hr",
  image: "bl-rt-image",
  text: {
    bold: "bl-rt-bold", italic: "bl-rt-italic", underline: "bl-rt-underline", strikethrough: "bl-rt-strike",
    underlineStrikethrough: "bl-rt-underline-strike", code: "bl-rt-code",
  },
};

// ---- icons (drawn with currentColor, 24px grid) ----

const ICONS: Record<string, string> = {
  bold: "M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8",
  italic: "M19 4h-9M14 20H5M15 4 9 20",
  underline: "M6 4v6a6 6 0 0 0 12 0V4M4 20h16",
  strikethrough: "M16 4H9a3 3 0 0 0-2.83 4M14 12a4 4 0 0 1 0 8H6M4 12h16",
  code: "m16 18 6-6-6-6M8 6l-6 6 6 6",
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  unlink: "M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71M8 2v3M2 8h3M16 22v-3M22 16h-3",
  bullet: "M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01",
  number: "M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1",
  quote: "M7 7h4v4c0 3-1.5 5-4 6M15 7h4v4c0 3-1.5 5-4 6",
  codeblock: "M4 4h16v16H4ZM10 9l-3 3 3 3M14 9l3 3-3 3",
  rule: "M3 12h18M7 7h10M7 17h10",
  image: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M21 15l-5-5L5 21",
  undo: "M3 7v6h6M21 17a9 9 0 0 0-15-6.7L3 13",
  redo: "M21 7v6h-6M3 17a9 9 0 0 1 15-6.7L21 13",
};
function Glyph({ name }: { name: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} />
    </svg>
  );
}

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");
const MOD = MAC ? "⌘" : "Ctrl+";

// ---- toolbar state ----

type Block = "paragraph" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "bullet" | "number" | "quote" | "code";
interface ToolState {
  block: Block;
  formats: Record<"bold" | "italic" | "underline" | "strikethrough" | "code", boolean>;
  link: string | null;
}
const NO_STATE: ToolState = { block: "paragraph", formats: { bold: false, italic: false, underline: false, strikethrough: false, code: false }, link: null };

function $readToolState(): ToolState {
  const sel = $getSelection();
  if (!$isRangeSelection(sel)) return NO_STATE;
  const anchor = sel.anchor.getNode();
  const top =
    anchor.getKey() === "root"
      ? anchor
      : ($findMatchingParent(anchor, (n) => {
          const p = n.getParent();
          return p !== null && $isRootOrShadowRoot(p);
        }) ?? anchor.getTopLevelElementOrThrow());
  let block: Block = "paragraph";
  if ($isListNode(top)) {
    const list = $getNearestNodeOfType(anchor, ListNode) ?? top;
    block = list.getListType() === "number" ? "number" : "bullet";
  } else if ($isHeadingNode(top)) block = top.getTag() as Block;
  else if ($isQuoteNode(top)) block = "quote";
  else if ($isCodeNode(top)) block = "code";
  const link = $findMatchingParent(anchor, $isLinkNode) ?? $findMatchingParent(sel.focus.getNode(), $isLinkNode);
  return {
    block,
    formats: {
      bold: sel.hasFormat("bold"), italic: sel.hasFormat("italic"), underline: sel.hasFormat("underline"),
      strikethrough: sel.hasFormat("strikethrough"), code: sel.hasFormat("code"),
    },
    link: $isLinkNode(link) ? link.getURL() : null,
  };
}

function setBlock(editor: LexicalEditor, current: Block, want: Block) {
  if (want === "bullet" || want === "number") {
    editor.dispatchCommand(current === want ? REMOVE_LIST_COMMAND : want === "bullet" ? INSERT_UNORDERED_LIST_COMMAND : INSERT_ORDERED_LIST_COMMAND, undefined);
    return;
  }
  if (current === "bullet" || current === "number") editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined);
  editor.update(() => {
    const sel = $getSelection();
    if (!$isRangeSelection(sel)) return;
    const target = current === want && want !== "paragraph" ? "paragraph" : want; // a second press turns it back
    if (target === "paragraph") $setBlocksType(sel, () => $createParagraphNode());
    else if (target === "quote") $setBlocksType(sel, () => $createQuoteNode());
    else if (target === "code") $setBlocksType(sel, () => $createCodeNode());
    else $setBlocksType(sel, () => $createHeadingNode(target));
  });
}

type Panel = { kind: "link"; url: string; editing: boolean } | { kind: "image"; src: string; alt: string };

function Btn({ label, keys, icon, active, disabled, onPress }: { label: string; keys?: string; icon: string; active?: boolean; disabled?: boolean; onPress(): void }) {
  return (
    <button
      type="button"
      className="bl-rt-btn"
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      title={keys ? `${label} (${keys})` : label}
      disabled={disabled}
      // Keep the editor's selection: the press never takes the focus away from the text.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
    >
      <Glyph name={icon} />
    </button>
  );
}

function Toolbar({ disabled, uploadImage }: { disabled?: boolean; uploadImage?: (file: File) => Promise<string> }) {
  const [editor] = useLexicalComposerContext();
  const [state, setState] = useState<ToolState>(NO_STATE);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const saved = useRef<BaseSelection | null>(null);

  useEffect(
    () =>
      mergeRegister(
        editor.registerUpdateListener(({ editorState }) => editorState.read(() => setState($readToolState()))),
        editor.registerCommand(CAN_UNDO_COMMAND, (v) => (setCanUndo(v), false), COMMAND_PRIORITY_LOW),
        editor.registerCommand(CAN_REDO_COMMAND, (v) => (setCanRedo(v), false), COMMAND_PRIORITY_LOW),
      ),
    [editor],
  );

  const keep = () => editor.getEditorState().read(() => (saved.current = $getSelection()?.clone() ?? null));
  const openLink = useCallback(() => {
    keep();
    const url = editor.getEditorState().read(() => $readToolState().link);
    setPanel({ kind: "link", url: url ?? "https://", editing: url !== null });
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps
  const openImage = () => (keep(), setPanel({ kind: "image", src: "https://", alt: "" }));
  const format = (f: TextFormatType) => editor.dispatchCommand(FORMAT_TEXT_COMMAND, f);

  // Shortcuts on top of Lexical's own (Ctrl+B / I / U, Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y).
  useEffect(
    () =>
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (e: KeyboardEvent) => {
          const mod = MAC ? e.metaKey : e.ctrlKey;
          if (!mod) return false;
          const k = e.key.toLowerCase();
          const run = (f: () => void) => (e.preventDefault(), f(), true);
          if (k === "k" && !e.shiftKey && !e.altKey) return run(openLink);
          if (k === "e" && !e.shiftKey && !e.altKey) return run(() => format("code"));
          if (k === "x" && e.shiftKey) return run(() => format("strikethrough"));
          const block = editor.getEditorState().read(() => $readToolState().block);
          if (e.altKey && (e.code === "Digit0" || e.code === "Digit2" || e.code === "Digit3"))
            return run(() => setBlock(editor, block, e.code === "Digit0" ? "paragraph" : e.code === "Digit2" ? "h2" : "h3"));
          if (e.shiftKey && e.code === "Digit7") return run(() => setBlock(editor, block, "number"));
          if (e.shiftKey && e.code === "Digit8") return run(() => setBlock(editor, block, "bullet"));
          if (e.shiftKey && e.code === "Digit9") return run(() => setBlock(editor, block, "quote"));
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    [editor, openLink], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** Put the remembered selection back and run `f` in one update. */
  const atSaved = (f: () => void) => {
    editor.update(() => {
      if (saved.current) $setSelection(saved.current.clone());
      f();
    });
    setPanel(null);
    editor.focus();
  };
  const applyLink = (url: string | null) =>
    atSaved(() => {
      const sel = $getSelection();
      if (!$isRangeSelection(sel)) return;
      const link = $findMatchingParent(sel.anchor.getNode(), $isLinkNode);
      if (url === null) {
        if ($isLinkNode(link) && sel.isCollapsed()) {
          for (const c of link.getChildren()) link.insertBefore(c);
          link.remove();
        } else $toggleLink(null);
      } else if ($isLinkNode(link) && sel.isCollapsed()) link.setURL(url).setRel(LINK_REL);
      else if (sel.isCollapsed()) $insertNodes([$createLinkNode(url, { rel: LINK_REL }).append($createTextNode(url))]);
      else $toggleLink(url, { rel: LINK_REL });
    });
  const insertImage = (src: string, alt: string) => atSaved(() => $insertNodes([$createImageNode(src.trim(), alt.trim())]));

  const b = state.block;
  const blockValue = b === "paragraph" || b === "h2" || b === "h3" ? b : "other";
  const off = disabled;
  return (
    <>
      <div className="bl-rt-toolbar" role="toolbar" aria-label="Formatting">
        <div className="bl-rt-group">
          <Btn label="Undo" keys={`${MOD}Z`} icon="undo" disabled={off || !canUndo} onPress={() => editor.dispatchCommand(UNDO_COMMAND, undefined)} />
          <Btn label="Redo" keys={MAC ? "⌘⇧Z" : "Ctrl+Y"} icon="redo" disabled={off || !canRedo} onPress={() => editor.dispatchCommand(REDO_COMMAND, undefined)} />
        </div>
        <div className="bl-rt-group">
          <select
            className="bl-rt-block"
            aria-label="Text style"
            disabled={off}
            value={blockValue}
            onChange={(e) => setBlock(editor, b, e.target.value as Block)}
          >
            <option value="paragraph">Paragraph</option>
            <option value="h2">Heading 2</option>
            <option value="h3">Heading 3</option>
            {blockValue === "other" && <option value="other" disabled>{BLOCK_NAME[b]}</option>}
          </select>
        </div>
        <div className="bl-rt-group">
          <Btn label="Bold" keys={`${MOD}B`} icon="bold" active={state.formats.bold} disabled={off} onPress={() => format("bold")} />
          <Btn label="Italic" keys={`${MOD}I`} icon="italic" active={state.formats.italic} disabled={off} onPress={() => format("italic")} />
          <Btn label="Underline" keys={`${MOD}U`} icon="underline" active={state.formats.underline} disabled={off} onPress={() => format("underline")} />
          <Btn label="Strikethrough" keys={`${MOD}Shift+X`} icon="strikethrough" active={state.formats.strikethrough} disabled={off} onPress={() => format("strikethrough")} />
          <Btn label="Inline code" keys={`${MOD}E`} icon="code" active={state.formats.code} disabled={off} onPress={() => format("code")} />
          <Btn label={state.link ? "Edit link" : "Link"} keys={`${MOD}K`} icon="link" active={state.link !== null} disabled={off} onPress={openLink} />
        </div>
        <div className="bl-rt-group">
          <Btn label="Bulleted list" keys={`${MOD}Shift+8`} icon="bullet" active={b === "bullet"} disabled={off} onPress={() => setBlock(editor, b, "bullet")} />
          <Btn label="Numbered list" keys={`${MOD}Shift+7`} icon="number" active={b === "number"} disabled={off} onPress={() => setBlock(editor, b, "number")} />
          <Btn label="Quote" keys={`${MOD}Shift+9`} icon="quote" active={b === "quote"} disabled={off} onPress={() => setBlock(editor, b, "quote")} />
          <Btn label="Code block" icon="codeblock" active={b === "code"} disabled={off} onPress={() => setBlock(editor, b, "code")} />
        </div>
        <div className="bl-rt-group">
          <Btn label="Horizontal rule" icon="rule" disabled={off} onPress={() => editor.dispatchCommand(INSERT_HORIZONTAL_RULE_COMMAND, undefined)} />
          <Btn label="Image" icon="image" disabled={off} onPress={openImage} />
        </div>
      </div>
      {panel?.kind === "link" && <LinkPanel panel={panel} onApply={applyLink} onCancel={() => (setPanel(null), editor.focus())} />}
      {panel?.kind === "image" && <ImagePanel panel={panel} uploadImage={uploadImage} onApply={insertImage} onCancel={() => (setPanel(null), editor.focus())} />}
    </>
  );
}

const BLOCK_NAME: Record<Block, string> = {
  paragraph: "Paragraph", h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", h4: "Heading 4", h5: "Heading 5", h6: "Heading 6",
  bullet: "Bulleted list", number: "Numbered list", quote: "Quote", code: "Code block",
};

function PanelShell({ label, children, onSubmit, onCancel }: { label: string; children: ReactNode; onSubmit(): void; onCancel(): void }) {
  // A form inside the record's form would submit it: this is a group with its own Enter and Esc handling instead.
  return (
    <div
      className="bl-rt-panel"
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.preventDefault(), onSubmit());
        if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onCancel());
      }}
    >
      {children}
    </div>
  );
}

function LinkPanel({ panel, onApply, onCancel }: { panel: Extract<Panel, { kind: "link" }>; onApply(url: string | null): void; onCancel(): void }) {
  const [url, setUrl] = useState(panel.url);
  const ok = validUrl(url) && url !== "https://";
  const submit = () => ok && onApply(url.trim());
  return (
    <PanelShell label="Link" onSubmit={submit} onCancel={onCancel}>
      <label className="bl-rt-field">
        <span>Link address</span>
        <input className="bcrud-input" type="url" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={!ok && url !== "https://" ? true : undefined} />
      </label>
      <div className="bl-rt-panel-actions">
        <button type="button" className="bcrud-button bcrud-primary" disabled={!ok} onClick={submit}>{panel.editing ? "Save link" : "Add link"}</button>
        {panel.editing && <button type="button" className="bcrud-button bcrud-danger-outline" onClick={() => onApply(null)}>Remove link</button>}
        <button type="button" className="bcrud-button" onClick={onCancel}>Cancel</button>
      </div>
    </PanelShell>
  );
}

function ImagePanel({ panel, uploadImage, onApply, onCancel }: {
  panel: Extract<Panel, { kind: "image" }>; uploadImage?: (file: File) => Promise<string>; onApply(src: string, alt: string): void; onCancel(): void;
}) {
  const [src, setSrc] = useState(panel.src);
  const [alt, setAlt] = useState(panel.alt);
  const [busy, setBusy] = useState<string>();
  const upload = async (file: File | undefined) => {
    if (!file || !uploadImage) return;
    setBusy("Uploading…");
    try {
      setSrc(await uploadImage(file));
      if (!alt) setAlt(file.name.replace(/\.[^.]+$/, ""));
      setBusy(undefined);
    } catch (e) {
      setBusy(`Upload failed: ${(e as Error).message}`);
    }
  };
  const ok = validUrl(src) && src !== "https://";
  const submit = () => ok && onApply(src, alt);
  return (
    <PanelShell label="Image" onSubmit={submit} onCancel={onCancel}>
      <label className="bl-rt-field">
        <span>Image address</span>
        <input className="bcrud-input" type="url" autoFocus value={src} onChange={(e) => setSrc(e.target.value)} />
      </label>
      {uploadImage && (
        <label className="bl-rt-field">
          <span>Or upload a file</span>
          <input className="bcrud-input" type="file" accept="image/*" onChange={(e) => void upload(e.target.files?.[0])} />
          {busy && <span className="bcrud-muted" role="status">{busy}</span>}
        </label>
      )}
      <label className="bl-rt-field">
        <span>Description (alt text)</span>
        <input className="bcrud-input" type="text" value={alt} onChange={(e) => setAlt(e.target.value)} />
      </label>
      <div className="bl-rt-panel-actions">
        <button type="button" className="bcrud-button bcrud-primary" disabled={!ok} onClick={submit}>Insert image</button>
        <button type="button" className="bcrud-button" onClick={onCancel}>Cancel</button>
      </div>
    </PanelShell>
  );
}

// ---- value in, value out ----

export const LEXICAL_EDITOR_ID = "lexical";

/** The editor state a value opens with: its Lexical JSON, or a Markdown body converted on open. */
export function initialEditorState(v: RichTextValue | undefined): InitialConfigType["editorState"] {
  if (v?.format === "lexical") return JSON.stringify(v.body);
  if (v?.format === "markdown" && typeof v.body === "string" && v.body.trim() !== "") {
    const md = v.body;
    return () => $convertFromMarkdownString(md, RICH_TRANSFORMERS);
  }
  return undefined;
}
/** What a value was converted from, carried on every later value so it is never lost. */
export function originalOf(v: RichTextValue | undefined): RichTextValue["original"] {
  if (v?.format === "markdown") return { format: "markdown", body: v.body };
  return v?.original;
}
export function toRichValue(state: EditorState, original: RichTextValue["original"]): RichTextValue {
  const out: RichTextValue = { editor: LEXICAL_EDITOR_ID, format: "lexical", body: { root: state.toJSON().root } };
  if (original) out.original = original;
  return out;
}

/** A Markdown value becomes editor JSON as soon as it opens, so saving keeps the converted body (and its source). */
function ConvertOnOpen({ original, converting, onChange }: { original: RichTextValue["original"]; converting: boolean; onChange(v: RichTextValue): void }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    if (!converting) return;
    editor.update(() => {}, { discrete: true });
    onChange(toRichValue(editor.getEditorState(), original));
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function Editable({ disabled }: { disabled?: boolean }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => editor.setEditable(!disabled), [editor, disabled]);
  return null;
}

export interface RichTextEditorProps {
  id: string;
  value: RichTextValue | undefined;
  onChange(value: RichTextValue): void;
  uploadImage?: (file: File) => Promise<string>;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}

export function RichTextEditor({ id, value, onChange, uploadImage, label, placeholder = "Start writing…", disabled, invalid, describedBy }: RichTextEditorProps) {
  // Read once: the editor owns its state after it opens (a value prop change does not reset the text being typed).
  const first = useRef(value);
  const original = useMemo(() => originalOf(first.current), []);
  const config = useMemo<InitialConfigType>(
    () => ({
      namespace: `rt-${id}`,
      nodes: RICH_NODES,
      theme: THEME,
      editable: !disabled,
      editorState: initialEditorState(first.current),
      onError: (e: Error) => console.error("[richtext]", e),
    }),
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const change = useRef(onChange);
  change.current = onChange;
  return (
    <LexicalComposer initialConfig={config}>
      <div className="bl-rt" data-invalid={invalid ? "true" : undefined} data-disabled={disabled ? "true" : undefined}>
        <Toolbar disabled={disabled} uploadImage={uploadImage} />
        <div className="bl-rt-scroll">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                id={id}
                className="bl-rt-content bcrud-markdown"
                aria-label={label}
                aria-invalid={invalid ? true : undefined}
                aria-describedby={describedBy}
                aria-placeholder={placeholder}
                placeholder={<div className="bl-rt-placeholder">{placeholder}</div>}
              />
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>
        <HistoryPlugin />
        <ListPlugin />
        <LinkPlugin validateUrl={validUrl} attributes={{ rel: LINK_REL }} />
        <HorizontalRulePlugin />
        <MarkdownShortcutPlugin transformers={RICH_TRANSFORMERS} />
        <OnChangePlugin ignoreSelectionChange onChange={(s) => change.current(toRichValue(s, original))} />
        <ConvertOnOpen original={original} converting={first.current?.format === "markdown"} onChange={(v) => change.current(v)} />
        <Editable disabled={disabled} />
      </div>
    </LexicalComposer>
  );
}
