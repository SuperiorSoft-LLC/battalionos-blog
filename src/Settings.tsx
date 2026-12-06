// SPDX-License-Identifier: Apache-2.0
// The Blog's settings page (admin): which editor writes post bodies. The choice is kept in the OS's per-app store
// (`bos.store`, key EDITOR_SETTING); the list is whatever editor plugins the app offers. Posts keep the format they were
// written in; a post opens in the chosen editor, which converts it (or shows a convert step) when the formats differ.
import type { ReactNode } from "react";
import type { EditorPlugin } from "./ext/richtext/contract";
import { Icon } from "./ui";

export const EDITOR_SETTING = "settings.postEditor";

export function Settings({ plugins, editor, onEditor, saving, children }: { plugins: readonly EditorPlugin[]; editor: string; onEditor(id: string): void; saving?: boolean; children?: ReactNode }) {
  return (
    <section className="blog-settings" aria-label="Settings">
      <div className="bcrud-card blog-settings-card">
        <header className="blog-settings-head">
          <span className="bl-modal-icon" data-tone="brand"><Icon name="edit" /></span>
          <div>
            <h2 className="bcrud-title">Post editor</h2>
            <p className="bcrud-muted">Which editor writes post bodies. Existing posts keep their content: a post opens in the chosen editor, converted if it was written in another.</p>
          </div>
        </header>
        <div className="blog-settings-options" role="radiogroup" aria-label="Post editor">
          {plugins.map((p) => (
            <label key={p.id} className="blog-settings-option" data-on={p.id === editor ? "true" : undefined}>
              <input type="radio" name="post-editor" value={p.id} checked={p.id === editor} disabled={saving} onChange={() => onEditor(p.id)} />
              <span className="blog-settings-option-text">
                <strong>{p.name}{p === plugins[0] && <span className="bl-chip blog-settings-default">Default</span>}</strong>
                {p.description && <span className="bcrud-muted">{p.description}</span>}
              </span>
            </label>
          ))}
        </div>
      </div>
      {children}
    </section>
  );
}
