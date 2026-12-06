// SPDX-License-Identifier: Apache-2.0
// The blog's small view pieces: icons, an initials avatar, a post cover (the post's image, else a drawn tile), the status
// chip and the dialog. Looks only: no data, no rules. Colours are the --bl-* tokens in styles.css.
import { useEffect, useId, useRef, type ReactNode } from "react";

/** A stable 0..5 tone for a text (a name, a slug, a tag), so the same thing always gets the same colour. */
export function toneOf(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h) % 6;
}

const PATHS: Record<string, ReactNode> = {
  arrow: <path d="M7 17 17 7M7 7h10v10" />,
  left: <path d="M19 12H5m7 7-7-7 7-7" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  plus: <path d="M12 5v14m-7-7h14" />,
  edit: <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />,
  trash: <path d="M3 6h18M8 6V4h8v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m5 5v6m4-6v6" />,
  file: <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8M8 17h5" />,
  lock: <path d="M7 11V7a5 5 0 0 1 10 0v4M5 11h14v10H5Z" />,
  unlock: <path d="M7 11V7a5 5 0 0 1 9.9-1M5 11h14v10H5Z" />,
  info: <path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-6v-4m0-4h.01" />,
  sync: <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16m0-4a9 9 0 0 1 15.5-6.3L21 8M21 3v5h-5M3 21v-5h5" />,
  check: <path d="M20 6 9 17l-5-5" />,
  history: <path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 3" />,
  download: <path d="M12 3v12m-5-5 5 5 5-5M5 21h14" />,
  upload: <path d="M12 21V9m-5 5 5-5 5 5M5 3h14" />,
  split: <path d="M4 4h6v16H4zM14 4h6v16h-6z" />,
};

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg className="bl-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}

/** The app's own mark (its icon, drawn in the brand colour). */
export function Mark() {
  return (
    <span className="bl-mark" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 21H5.5A2.5 2.5 0 0 1 3 18.5v-13A2.5 2.5 0 0 1 5.5 3h11A2.5 2.5 0 0 1 19 5.5V11M7 7.5h8M7 11.5h6M7 15.5h3M19 12.5 21.5 15 15.5 21H13v-2.5Z" />
      </svg>
    </span>
  );
}

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export function Avatar({ name, size = "md" }: { name: string | undefined; size?: "sm" | "md" | "lg" }) {
  const n = name ?? "";
  return (
    <span className={`bl-avatar bl-avatar-${size}`} data-tone={toneOf(n)} aria-hidden="true">
      {initials(n)}
    </span>
  );
}

/** A post's cover: its image when it has one, else a drawn tile in the post's tone (never an empty box). */
export function Cover({ src, seed, className = "" }: { src?: unknown; seed: string; className?: string }) {
  if (typeof src === "string" && src) return <img className={`bl-cover ${className}`} src={src} alt="" loading="lazy" />;
  return (
    <span className={`bl-cover bl-cover-drawn ${className}`} data-tone={toneOf(seed)} aria-hidden="true">
      <span className="bl-cover-shape bl-cover-a" />
      <span className="bl-cover-shape bl-cover-b" />
      <span className="bl-cover-shape bl-cover-c" />
    </span>
  );
}

export function StatusChip({ value }: { value: unknown }) {
  const v = value === "published" ? "published" : value === "draft" ? "draft" : "";
  if (!v) return <span className="bcrud-empty">—</span>;
  return (
    <span className="bl-chip" data-status={v}>
      <span className="bl-chip-dot" aria-hidden="true" />
      {v === "published" ? "Published" : "Draft"}
    </span>
  );
}

/**
 * A dialog over the page: Esc, the close button and a click on the scrim call `onClose`. Focus moves into the dialog
 * when it opens and back where it was when it closes. `title` is optional (the delete confirm brings its own).
 */
export function Modal({ title, sub, icon, tone = "brand", label, wide, onClose, children }: {
  title?: string; sub?: string; icon: string; tone?: "brand" | "danger"; label?: string; wide?: boolean; onClose(): void; children: ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>("input, textarea, select, button.bcrud-button");
    (first ?? box.current)?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      before?.focus?.();
    };
  }, []);
  return (
    <div className="bl-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className={wide ? "bl-modal bl-modal-wide" : "bl-modal"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? id : undefined}
        aria-label={title ? undefined : label}
        tabIndex={-1}
      >
        <header className="bl-modal-head">
          <span className="bl-modal-icon" data-tone={tone}>
            <Icon name={icon} />
          </span>
          <button type="button" className="bl-iconbtn bl-modal-x" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </header>
        {title && (
          <div className="bl-modal-titles">
            <h2 className="bl-modal-title" id={id}>{title}</h2>
            {sub && <p className="bl-modal-sub">{sub}</p>}
          </div>
        )}
        <div className="bl-modal-body">{children}</div>
      </div>
    </div>
  );
}
