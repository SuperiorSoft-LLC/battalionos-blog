// SPDX-License-Identifier: Apache-2.0
// The stored rich-text value and its safe HTML. The value is the Lexical editor state JSON (`{root: {...}}`, the same
// shape Payload CMS stores), plus `markdown` when it was converted from an older Markdown value, so that text is never
// lost. The HTML is built here from the JSON by a whitelist of node types: every text is escaped, links and images keep
// only http(s), mailto, relative or `#` addresses, links get rel="noopener noreferrer". No raw HTML ever passes through.
// Framework-free (no Lexical import), so a store, a script or a test can use it.
import { safeUrl } from "../markdown";

export interface RichNode {
  type: string;
  children?: RichNode[];
  [key: string]: unknown;
}
export interface RichValue {
  root: RichNode;
  /** The Markdown this value was converted from, kept as it was. */
  markdown?: string;
}

export function isRichValue(v: unknown): v is RichValue {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const root = (v as RichValue).root;
  return typeof root === "object" && root !== null && root.type === "root" && Array.isArray(root.children);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const kids = (n: RichNode) => (Array.isArray(n.children) ? n.children : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

// Lexical's text format bits.
const BOLD = 1, ITALIC = 2, STRIKE = 4, UNDERLINE = 8, CODE = 16, SUB = 32, SUP = 64;

function text(n: RichNode): string {
  let s = esc(str(n.text));
  const f = typeof n.format === "number" ? n.format : 0;
  if (f & CODE) s = `<code>${s}</code>`;
  if (f & SUB) s = `<sub>${s}</sub>`;
  if (f & SUP) s = `<sup>${s}</sup>`;
  if (f & STRIKE) s = `<s>${s}</s>`;
  if (f & UNDERLINE) s = `<u>${s}</u>`;
  if (f & ITALIC) s = `<em>${s}</em>`;
  if (f & BOLD) s = `<strong>${s}</strong>`;
  return s;
}

/** The text of a code block, line breaks kept, no inner markup. */
function codeText(n: RichNode): string {
  return kids(n).map((c) => (c.type === "linebreak" ? "\n" : c.type === "tab" ? "\t" : esc(str(c.text)))).join("");
}

function node(n: RichNode): string {
  const inner = () => kids(n).map(node).join("");
  switch (n.type) {
    case "root":
      return kids(n).map(node).join("\n");
    case "paragraph":
      return `<p>${inner()}</p>`;
    case "heading": {
      const tag = /^h[1-6]$/.test(str(n.tag)) ? str(n.tag) : "h2";
      return `<${tag}>${inner()}</${tag}>`;
    }
    case "quote":
      return `<blockquote>${inner()}</blockquote>`;
    case "list": {
      const ordered = n.listType === "number";
      const start = ordered && typeof n.start === "number" && Number.isInteger(n.start) && n.start !== 1 ? ` start="${n.start}"` : "";
      return ordered ? `<ol${start}>${inner()}</ol>` : `<ul>${inner()}</ul>`;
    }
    case "listitem":
      return `<li>${inner()}</li>`;
    case "link":
    case "autolink": {
      const href = safeUrl(str(n.url));
      return href ? `<a href="${esc(href)}" rel="noopener noreferrer">${inner()}</a>` : inner();
    }
    case "code":
      return `<pre><code>${codeText(n)}</code></pre>`;
    case "text":
    case "code-highlight":
      return text(n);
    case "linebreak":
      return "<br>";
    case "tab":
      return "\t";
    case "horizontalrule":
      return "<hr>";
    case "image": {
      const src = safeUrl(str(n.src));
      return src ? `<img src="${esc(src)}" alt="${esc(str(n.alt))}" loading="lazy">` : esc(str(n.alt));
    }
    default:
      // A node type this renderer does not know: its children's text only, never its own markup.
      return inner();
  }
}

/** A rich-text value to HTML that is safe to put in the page (see the head of this file). */
export function richToHtml(v: RichValue): string {
  return node(v.root);
}

/** The plain text of a value: for a table cell, an excerpt or a search. */
export function richText(v: RichValue): string {
  const walk = (n: RichNode): string =>
    n.type === "text" || n.type === "code-highlight" ? str(n.text) : n.type === "image" ? str(n.alt) : kids(n).map(walk).join(n.type === "root" ? "\n" : " ");
  return walk(v.root).replace(/\s+/g, " ").trim();
}

/** True when a value holds no text, image or rule (an editor's empty paragraph): a required field refuses it. */
export function richIsEmpty(v: RichValue): boolean {
  const has = (n: RichNode): boolean =>
    ((n.type === "text" || n.type === "code-highlight") && str(n.text).trim() !== "") || n.type === "image" || n.type === "horizontalrule" || kids(n).some(has);
  return !has(v.root);
}

// ---- to Markdown (framework-free, so a Markdown editor can convert without loading Lexical) ----

const mdEsc = (s: string) => s.replace(/([\`*_[\]])/g, "\$1");

function mdInline(nodes: RichNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === "text" || n.type === "code-highlight") {
        const f = typeof n.format === "number" ? n.format : 0;
        const raw = str(n.text);
        if (raw === "") return "";
        if (f & CODE) return "`" + raw.replace(/`/g, "'") + "`";
        // Keep the marks inside the text's own spaces: "**bold** " not "**bold **".
        const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw)!;
        let s = mdEsc(core!);
        if (!s) return raw;
        if (f & STRIKE) s = `~~${s}~~`;
        if (f & ITALIC) s = `*${s}*`;
        if (f & BOLD) s = `**${s}**`;
        return lead + s + trail; // underline, sub, sup: Markdown has no mark, the text stays
      }
      if (n.type === "link" || n.type === "autolink") {
        const href = safeUrl(str(n.url));
        const t = mdInline(kids(n));
        return href ? `[${t}](${href})` : t;
      }
      if (n.type === "image") {
        const src = safeUrl(str(n.src));
        return src ? `![${str(n.alt).replace(/[[\]]/g, "")}](${src})` : str(n.alt);
      }
      if (n.type === "linebreak") return "  \n";
      if (n.type === "tab") return "\t";
      return mdInline(kids(n));
    })
    .join("");
}

function mdList(n: RichNode, depth: number): string[] {
  const ordered = n.listType === "number";
  let i = typeof n.start === "number" ? n.start : 1;
  const out: string[] = [];
  for (const item of kids(n)) {
    const nested = kids(item).filter((c) => c.type === "list");
    const inline = kids(item).filter((c) => c.type !== "list");
    const pad = "   ".repeat(depth);
    if (inline.length || !nested.length) out.push(`${pad}${ordered ? `${i++}.` : "-"} ${mdInline(inline)}`);
    for (const l of nested) out.push(...mdList(l, depth + 1));
  }
  return out;
}

function mdBlock(n: RichNode): string {
  switch (n.type) {
    case "heading": {
      const level = /^h([1-6])$/.exec(str(n.tag))?.[1] ?? "2";
      return `${"#".repeat(+level)} ${mdInline(kids(n))}`;
    }
    case "quote":
      return mdInline(kids(n)).split("\n").map((l) => `> ${l}`).join("\n");
    case "list":
      return mdList(n, 0).join("\n");
    case "code":
      return "```\n" + kids(n).map((c) => (c.type === "linebreak" ? "\n" : c.type === "tab" ? "\t" : str(c.text))).join("") + "\n```";
    case "horizontalrule":
      return "***";
    default:
      return mdInline(kids(n));
  }
}

/** A rich-text value as Markdown: what the Markdown editor converts it to. Underline, sub and superscript are dropped. */
export function richToMarkdown(v: RichValue): string {
  return kids(v.root).map(mdBlock).filter((b) => b !== "").join("\n\n");
}
