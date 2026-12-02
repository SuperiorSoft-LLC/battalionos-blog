// SPDX-License-Identifier: Apache-2.0
// The Lexical plugin's mount: its own React root inside the host's element, so the host stays framework-free.
import { createRoot } from "react-dom/client";
import type { EditorHandle, MountOptions, RichTextValue } from "../contract";
import { RichTextEditor } from "../Editor";

export function mountLexical(el: HTMLElement, opts: MountOptions): EditorHandle {
  const root = createRoot(el);
  let value = opts.value;
  let live = { ...opts };
  const onChange = (v: RichTextValue) => {
    value = v;
    opts.onChange(v);
  };
  const render = () =>
    root.render(
      <RichTextEditor
        id={live.id}
        value={opts.value}
        onChange={onChange}
        uploadImage={opts.uploadImage}
        label={live.label}
        placeholder={live.placeholder}
        disabled={live.disabled}
        invalid={live.invalid}
        describedBy={live.describedBy}
      />,
    );
  render();
  return {
    getValue: () => value,
    update(next) {
      live = { ...live, ...next };
      render();
    },
    // Not during the host's own commit: React refuses a synchronous unmount while it is rendering.
    destroy: () => queueMicrotask(() => root.unmount()),
  };
}
