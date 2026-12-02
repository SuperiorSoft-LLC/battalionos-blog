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
