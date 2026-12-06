// SPDX-License-Identifier: Apache-2.0
// The rich-text document model (Lexical, MIT): the node classes an editor registers, an inline image node, and the
// Markdown transformers used both for import (an older Markdown value opened in the editor) and for the shortcuts
// while typing (`## `, `- `, `**bold**`, `[text](url)`, `![alt](url)`, `---`, ``` ``` ```).
import { CodeHighlightNode, CodeNode } from "@lexical/code-core";
import { AutoLinkNode, LinkNode } from "@lexical/link";
import { ListItemNode, ListNode } from "@lexical/list";
import {
  BOLD_ITALIC_STAR, BOLD_ITALIC_UNDERSCORE, BOLD_STAR, BOLD_UNDERSCORE, CODE, HEADING, INLINE_CODE, ITALIC_STAR,
  ITALIC_UNDERSCORE, LINK, ORDERED_LIST, QUOTE, STRIKETHROUGH, UNORDERED_LIST,
  type ElementTransformer, type TextMatchTransformer, type Transformer,
} from "@lexical/markdown";
import { $createHorizontalRuleNode, $isHorizontalRuleNode, HorizontalRuleNode } from "@lexical/react/LexicalHorizontalRuleNode";
import { HeadingNode, QuoteNode } from "@lexical/rich-text";
import {
  $applyNodeReplacement, $createTextNode, DecoratorNode,
  type EditorConfig, type Klass, type LexicalNode, type NodeKey, type SerializedLexicalNode, type Spread,
} from "lexical";
import type { ReactNode } from "react";
import { safeUrl } from "../markdown";

export type SerializedImageNode = Spread<{ src: string; alt: string }, SerializedLexicalNode>;

/** An image in the text, by address (http(s) or relative). An unsafe address is never drawn. */
export class ImageNode extends DecoratorNode<ReactNode> {
  __src: string;
  __alt: string;

  static getType(): string {
    return "image";
  }
  static clone(node: ImageNode): ImageNode {
    return new ImageNode(node.__src, node.__alt, node.__key);
  }
  static importJSON(json: SerializedImageNode): ImageNode {
    return $createImageNode(json.src, json.alt);
  }
  constructor(src: string, alt = "", key?: NodeKey) {
    super(key);
    this.__src = src;
    this.__alt = alt;
  }
  exportJSON(): SerializedImageNode {
    return { ...super.exportJSON(), type: "image", version: 1, src: this.__src, alt: this.__alt };
  }
  getSrc(): string {
    return this.getLatest().__src;
  }
  getAlt(): string {
    return this.getLatest().__alt;
  }
  createDOM(config: EditorConfig): HTMLElement {
    const span = document.createElement("span");
    const cls = (config.theme as { image?: string }).image;
    if (cls) span.className = cls;
    return span;
  }
  updateDOM(): false {
    return false;
  }
  isInline(): boolean {
    return true;
  }
  getTextContent(): string {
    return "";
  }
  decorate(): ReactNode {
    const src = safeUrl(this.__src);
    return src ? <img src={src} alt={this.__alt} draggable={false} /> : <span>{this.__alt}</span>;
  }
}

export function $createImageNode(src: string, alt = ""): ImageNode {
  return $applyNodeReplacement(new ImageNode(src, alt));
}
export function $isImageNode(node: LexicalNode | null | undefined): node is ImageNode {
  return node instanceof ImageNode;
}

/** Every node the editor and the stored documents use. */
export const RICH_NODES: Klass<LexicalNode>[] = [
  HeadingNode, QuoteNode, ListNode, ListItemNode, LinkNode, AutoLinkNode, CodeNode, CodeHighlightNode, HorizontalRuleNode, ImageNode,
];

/** `![alt](url)`: an image (before LINK, which would otherwise take `[alt](url)`). */
export const IMAGE: TextMatchTransformer = {
  dependencies: [ImageNode],
  export: (node) => ($isImageNode(node) ? `![${node.getAlt()}](${node.getSrc()})` : null),
  importRegExp: /!\[([^\]]*)\]\(([^()\s]+)\)/,
  regExp: /!\[([^\]]*)\]\(([^()\s]+)\)$/,
  replace: (textNode, match) => {
    const alt = match[1] ?? "";
    const src = match[2] ?? "";
    textNode.replace(safeUrl(src) ? $createImageNode(src, alt) : $createTextNode(alt));
  },
  trigger: ")",
  type: "text-match",
};

/** `---`, `***` or `___` on its own line: a rule. */
export const RULE: ElementTransformer = {
  dependencies: [HorizontalRuleNode],
  export: (node) => ($isHorizontalRuleNode(node) ? "***" : null),
  regExp: /^(---|\*\*\*|___)\s?$/,
  replace: (parent, _children, _match, isImport) => {
    const rule = $createHorizontalRuleNode();
    if (isImport || parent.getNextSibling() != null) parent.replace(rule);
    else parent.insertBefore(rule);
    rule.selectNext();
  },
  type: "element",
};

/** The Markdown this editor reads and types: no check lists, no highlight (the toolbar has neither). */
export const RICH_TRANSFORMERS: Transformer[] = [
  HEADING, QUOTE, UNORDERED_LIST, ORDERED_LIST, RULE, CODE,
  IMAGE, LINK,
  INLINE_CODE, BOLD_ITALIC_STAR, BOLD_ITALIC_UNDERSCORE, BOLD_STAR, BOLD_UNDERSCORE, ITALIC_STAR, ITALIC_UNDERSCORE, STRIKETHROUGH,
];
