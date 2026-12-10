"use client";

import { type ReactNode, useCallback, useEffect, useId, useRef } from "react";
import { useSheetDrag } from "@/components/app/mobile/Gestures";
import { Icon } from "@/components/Icons";

/**
 * A bottom sheet for short choices, menus and previews on phones. Built on
 * <dialog>: focus stays inside, the page behind is inert, Escape closes it and
 * focus returns to the button that opened it.
 */
export function Sheet({ open, onClose, title, children, dismissible = true, className = "" }: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** False for sheets holding unsaved choices: then only the close button and Escape close it, not a tap outside. */
  dismissible?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const inner = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const closeNow = useCallback(() => ref.current?.close(), []);
  const timer = useRef(0);
  /** Slide down, then close: the sheet leaves the way it came in. */
  const closeSheet = useCallback(() => {
    const dialog = ref.current;
    if (!dialog?.open || dialog.dataset.closing !== undefined) return;
    const phone = window.matchMedia("(max-width: 767px)").matches;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!phone || still) { dialog.close(); return; }
    dialog.dataset.closing = "";
    timer.current = window.setTimeout(() => { delete dialog.dataset.closing; dialog.close(); }, 280);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useSheetDrag(inner, handle, dismissible, closeNow);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) closeSheet();
  }, [open, closeSheet]);

  return (
    <dialog ref={ref} className={`sheet ${className}`} aria-label={title} onClose={onClose}
      onCancel={(e) => { e.preventDefault(); closeSheet(); }}
      onClick={(e) => dismissible && e.target === ref.current && closeSheet()}>
      <div className="sheet-inner" ref={inner}>
        <div className="sheet-drag" ref={handle}>
        <span className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-head">
          {/* Only while open, so a closed menu adds no heading to the page outline (crawlers read it ahead of the h1).
              The dialog is named by aria-label: a label pointing at a heading that appears later isn't always picked up. */}
          {open && <h2 id={titleId}>{title}</h2>}
          <button type="button" className="icon-btn" onClick={closeSheet}>
            <Icon.close /><span className="sr-only">Close</span>
          </button>
        </div>
        </div>
        <div className="sheet-body">{open && children}</div>
      </div>
    </dialog>
  );
}
