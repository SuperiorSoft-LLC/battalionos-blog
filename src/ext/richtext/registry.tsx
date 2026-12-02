// SPDX-License-Identifier: Apache-2.0
// The host side of the editor plugin contract: which plugins an app offers, which one a field uses (the app's choice,
// e.g. a setting, then the field definition's `editor` option, then the first plugin), and <EditorHost>, which mounts
// the chosen plugin into an element and passes its values to the form. The host knows nothing of any one editor.
import type { FieldDef } from "@battalion/crud";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { canOpen, type EditorHandle, type EditorPlugin, type MountOptions, type RichTextValue } from "./contract";
import { RICH_FORMATS } from "./formats";
import { lexicalEditor } from "./plugins/lexical";
import { markdownEditor } from "./plugins/markdown";

/** The built-in plugins, the default first. */
export const DEFAULT_EDITOR_PLUGINS: readonly EditorPlugin[] = [lexicalEditor, markdownEditor];

export interface RichTextEditors {
  plugins: readonly EditorPlugin[];
  /** The app's pick for a field (a setting); undefined falls back to the field's `editor` option, then the first plugin. */
  choose?(def: FieldDef): string | undefined;
  uploadImage?: (file: File) => Promise<string>;
}

const Ctx = createContext<RichTextEditors>({ plugins: DEFAULT_EDITOR_PLUGINS });

export function RichTextEditorsProvider({ children, ...value }: RichTextEditors & { children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useRichTextEditors = () => useContext(Ctx);

export function pickEditor(cfg: RichTextEditors, def: FieldDef): EditorPlugin {
  const opt = (def as { editor?: unknown }).editor;
  const want = cfg.choose?.(def) ?? (typeof opt === "string" ? opt : undefined);
  return cfg.plugins.find((p) => p.id === want) ?? cfg.plugins[0]!;
}

function currentTheme(): "light" | "dark" {
  const s = typeof document !== "undefined" ? document.documentElement.dataset.bosScheme : undefined;
  if (s === "light" || s === "dark") return s;
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export interface EditorHostProps extends Omit<MountOptions, "theme" | "uploadImage"> {
  plugin: EditorPlugin;
  uploadImage?: (file: File) => Promise<string>;
}

/** Mounts `plugin` once per plugin (a swap remounts it); later option changes go through the handle's `update`. */
export function EditorHost({ plugin, value, onChange, uploadImage, ...rest }: EditorHostProps) {
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<EditorHandle | undefined>(undefined);
  const change = useRef(onChange);
  change.current = onChange;
  const [failed, setFailed] = useState<string>();
  const [loading, setLoading] = useState(true);
  const opens = canOpen(plugin, value?.format);
  const live = { disabled: rest.disabled, invalid: rest.invalid, describedBy: rest.describedBy };
  const liveRef = useRef(live);
  liveRef.current = live;

  useEffect(() => {
    if (opens === "no" || !box.current) return;
    let dead = false;
    const el = document.createElement("div");
    box.current.append(el);
    setLoading(true);
    setFailed(undefined);
    Promise.resolve(
      plugin.mount(el, { ...rest, ...liveRef.current, value, uploadImage, theme: currentTheme(), onChange: (v: RichTextValue) => change.current(v) }),
    ).then(
      (h) => {
        if (dead) return h.destroy();
        handle.current = h;
        setLoading(false);
      },
      (e: Error) => {
        if (!dead) (setFailed(e.message), setLoading(false));
      },
    );
    return () => {
      dead = true;
      handle.current?.destroy();
      handle.current = undefined;
      queueMicrotask(() => el.remove());
    };
  }, [plugin]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => handle.current?.update?.(live), [live.disabled, live.invalid, live.describedBy]); // eslint-disable-line react-hooks/exhaustive-deps

  if (opens === "no")
    return (
      <p className="bcrud-banner bl-rt-cannot" role="alert">
        This text is in {RICH_FORMATS[value!.format]?.name ?? value!.format}, which the {plugin.name} editor cannot open. Pick another editor.
      </p>
    );
  return (
    <div className="bl-editor-host" data-editor={plugin.id}>
      {loading && <div className="bl-rt bl-rt-loading" role="status">Loading the editor…</div>}
      {failed && <p className="bcrud-banner" role="alert">The editor failed to load: {failed}</p>}
      <div ref={box} />
    </div>
  );
}
