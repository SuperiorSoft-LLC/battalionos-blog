// SPDX-License-Identifier: Apache-2.0
// The body formats a rich-text value can be in, and how each is shown: rendering depends on the format only, never on
// the editor that wrote it. An app adds a format by adding an entry (and an editor plugin that writes it).
import { markdownText, renderMarkdown } from "../markdown";
import { isLexicalState } from "./contract";
import { richIsEmpty, richText, richToHtml, type RichValue } from "./value";

export interface RichTextFormat {
  id: string;
  name: string;
  /** The body is this format's. */
  is(body: unknown): boolean;
  /** Safe HTML (every text escaped, every address filtered). */
  toHtml(body: unknown): string;
  toText(body: unknown): string;
  isEmpty(body: unknown): boolean;
}

export const lexicalFormat: RichTextFormat = {
  id: "lexical",
  name: "Rich text (Lexical JSON)",
  is: isLexicalState,
  toHtml: (b) => richToHtml(b as RichValue),
  toText: (b) => richText(b as RichValue),
  isEmpty: (b) => richIsEmpty(b as RichValue),
};

export const markdownFormat: RichTextFormat = {
  id: "markdown",
  name: "Markdown",
  is: (b) => typeof b === "string",
  toHtml: (b) => renderMarkdown(String(b)),
  toText: (b) => markdownText(String(b)),
  isEmpty: (b) => String(b).trim() === "",
};

export const RICH_FORMATS: Readonly<Record<string, RichTextFormat>> = { lexical: lexicalFormat, markdown: markdownFormat };
