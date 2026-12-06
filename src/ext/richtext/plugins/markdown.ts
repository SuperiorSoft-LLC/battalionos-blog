// SPDX-License-Identifier: Apache-2.0
// The second editor plugin: a plain Markdown text box, framework-free (DOM only, no dependency). It is the fallback
// editor and the proof that editors swap. It writes the "markdown" format. A rich-text (Lexical) value is not changed
// behind the person's back: the plugin shows a clear "Convert to Markdown" step first, and keeps the value it converted
// from as the new value's `original`.
import type { EditorPlugin, MountOptions, RichTextValue } from "../contract";
import { RICH_FORMATS } from "../formats";
import { richToMarkdown, type RichValue } from "../value";

function el(tag: string, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}

function textBox(opts: MountOptions, text: string, write: (t: string) => void): HTMLTextAreaElement {
  const t = el("textarea", { id: opts.id, className: "bcrud-input bl-md-input", rows: 14, value: text, placeholder: opts.placeholder ?? "Write in Markdown…", spellcheck: true }) as HTMLTextAreaElement;
  if (opts.label) t.setAttribute("aria-label", opts.label);
  t.addEventListener("input", () => write(t.value));
  return t;
}

export const markdownEditor: EditorPlugin = {
  id: "markdown",
  name: "Markdown",
  description: "A plain text box: # heading, **bold**, *italic*, [link](https://...), - list. Rich-text posts are converted on request.",
  formats: ["markdown"],
  convertsFrom: ["lexical"],
  mount(host, opts) {
    let value: RichTextValue | undefined = opts.value;
    let original = value?.format === "markdown" ? value.original : undefined;
    const write = (body: string) => {
      value = { editor: "markdown", format: "markdown", body, ...(original ? { original } : {}) };
      opts.onChange(value);
    };
    const wrap = el("div", { className: "bl-md" });
    host.append(wrap);
    let box: HTMLTextAreaElement | undefined;
    const apply = (o: Partial<MountOptions>) => {
      if (!box) return;
      if (o.disabled !== undefined) box.disabled = o.disabled;
      if (o.invalid !== undefined) box.toggleAttribute("aria-invalid", !!o.invalid);
      if (o.describedBy !== undefined) box.setAttribute("aria-describedby", o.describedBy);
      else if ("describedBy" in o) box.removeAttribute("aria-describedby");
    };
    const showBox = (text: string) => {
      box = textBox(opts, text, write);
      wrap.replaceChildren(box);
      apply(opts);
    };

    if (value && value.format === "lexical") {
      // The convert step: nothing changes until the person asks for it.
      const from = value;
      const md = richToMarkdown(from.body as RichValue);
      const button = el("button", { type: "button", className: "bcrud-button bcrud-primary bl-md-convert-btn", disabled: !!opts.disabled }, "Convert to Markdown") as HTMLButtonElement;
      button.addEventListener("click", () => {
        original = { format: from.format, body: from.body };
        write(md);
        showBox(md);
        box?.focus();
      });
      wrap.append(
        el("div", { className: "bl-md-convert" },
          el("p", { className: "bl-md-convert-text" },
            "This text was written in ", el("strong", {}, RICH_FORMATS[from.format]?.name ?? from.format), ". ",
            "To edit it here, convert it to Markdown: headings, lists, quotes, code, links, images, bold and italic are kept; underline is dropped. ",
            "The original is kept with the post, and the rich-text editor opens the Markdown again."),
          el("pre", { className: "bl-md-preview", title: "Markdown preview" }, md),
          button,
        ),
      );
      wrap.setAttribute("role", "group");
      wrap.setAttribute("aria-label", "Convert to Markdown");
    } else {
      showBox(typeof value?.body === "string" ? value.body : "");
    }

    return {
      getValue: () => value,
      update: (o) => apply(o),
      destroy: () => wrap.remove(),
    };
  },
};
