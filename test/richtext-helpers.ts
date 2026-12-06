// SPDX-License-Identifier: Apache-2.0
// Test helpers for the rich-text editor in jsdom: reach the Lexical editor behind a field's contenteditable and write
// into it the way typing would (an editor update; the editor's change listener hands the value to the form).
import { $convertFromMarkdownString } from "@lexical/markdown";
import { $getRoot, type LexicalEditor } from "lexical";
import { act } from "react";
import { RICH_TRANSFORMERS } from "../src/ext/richtext/nodes";

export function editorIn(scope: ParentNode, field = "body"): LexicalEditor {
  const ce = scope.querySelector(`[data-field="${field}"] [contenteditable]`) ?? scope.querySelector("[contenteditable]");
  const editor = (ce as unknown as { __lexicalEditor?: LexicalEditor } | null)?.__lexicalEditor;
  if (!editor) throw new Error(`no rich-text editor in field ${field}`);
  return editor;
}

/** Replace the body's text with this Markdown (converted by the editor, as its shortcuts would). */
export function writeBody(scope: ParentNode, markdown: string, field = "body"): void {
  editorIn(scope, field).update(
    () => {
      $getRoot().clear();
      $convertFromMarkdownString(markdown, RICH_TRANSFORMERS);
    },
    { discrete: true },
  );
}

/** The editor is its own lazily loaded chunk: wait until a form shows it (at most ~5 s). */
export async function waitForEditor(scope: () => ParentNode | null): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (scope()?.querySelector("[contenteditable]")) return;
    await act(async () => new Promise((r) => setTimeout(r, 50)));
  }
  throw new Error("the rich-text editor did not load");
}
