// SPDX-License-Identifier: Apache-2.0
// The default editor plugin: Lexical (MIT), Payload-style (Editor.tsx). It writes the "lexical" format (the editor
// state JSON) and opens Markdown by converting it on open, keeping the Markdown as the value's `original`. All of its
// code (and Lexical itself) is one chunk, loaded on the first mount.
import type { EditorPlugin } from "../contract";

export const lexicalEditor: EditorPlugin = {
  id: "lexical",
  name: "Rich text",
  description: "A WYSIWYG editor (Lexical): a toolbar, keyboard shortcuts and Markdown shortcuts while typing.",
  formats: ["lexical"],
  convertsFrom: ["markdown"],
  async mount(el, opts) {
    const { mountLexical } = await import("./lexical-mount");
    return mountLexical(el, opts);
  },
};
