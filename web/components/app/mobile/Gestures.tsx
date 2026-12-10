"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

/*
 * Touch gestures that make the phone dashboard behave like a native app.
 * Each one follows the finger 1:1, decides on release from distance and speed
 * (measured over the last ~80 ms, not one noisy event), and settles without overshoot.
 * Nothing here runs for mouse or keyboard users. With reduced motion the movement
 * is skipped but the action still happens.
 */

export const PHONE_QUERY = "(max-width: 767px)";
const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = () => typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;
/** Installed to the home screen: the browser has no back swipe of its own there. */
const standalone = () => typeof window !== "undefined" &&
  (window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
/** iOS sheet curve: fast start, no overshoot. */
export const SHEET_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const SETTLE = `transform 450ms ${SHEET_EASE}`;

/** Resistance past a limit, so a pull slows down before it stops (no hard wall). */
export function rubberband(distance: number, limit: number) {
  return (distance * limit * 0.55) / (limit + 0.55 * Math.abs(distance));
}

/** Speed in px/ms over the last ~80 ms of samples. */
function tracker() {
  let samples: { v: number; t: number }[] = [];
  return {
    reset(v: number, t: number) { samples = [{ v, t }]; },
    add(v: number, t: number) { samples.push({ v, t }); while (samples.length > 2 && t - samples[0].t > 80) samples.shift(); },
    velocity() { if (samples.length < 2) return 0; const a = samples[0], b = samples[samples.length - 1]; return (b.v - a.v) / Math.max(1, b.t - a.t); },
  };
}

/**
 * Swipe from the left edge to go back, as in iOS. Only in the installed app:
 * in Safari the browser's own edge swipe already does this, and both at once
 * would animate twice. The page follows the finger; past a third of the
 * screen, or with a quick flick, it goes back.
 */
export function useSwipeBack(target: RefObject<HTMLElement | null>, enabled: boolean, onBack: () => void) {
  useEffect(() => {
    if (!enabled || !standalone()) return;
    const speed = tracker();
    let startX = 0, startY = 0, lastX = 0, tracking = false, decided = false, timer = 0;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!phone() || e.touches.length !== 1 || t.clientX > 24) return;
      window.clearTimeout(timer);
      tracking = true; decided = false; startX = lastX = t.clientX; startY = t.clientY; speed.reset(t.clientX, e.timeStamp);
    };
    const move = (e: TouchEvent) => {
      if (!tracking) return;
      const t = e.touches[0];
      const dx = t.clientX - startX, dy = t.clientY - startY;
      if (!decided) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        decided = true;
        if (Math.abs(dy) > Math.abs(dx)) { tracking = false; return; }
      }
      lastX = t.clientX; speed.add(t.clientX, e.timeStamp);
      const node = target.current; if (!node || reduced()) return;
      node.style.transition = "none";
      node.style.transform = `translateX(${Math.max(0, dx)}px)`;
    };
    const end = () => {
      if (!tracking) return;
      tracking = false;
      const node = target.current, dx = lastX - startX, v = speed.velocity();
      const go = decided && (dx > window.innerWidth / 3 || (v > 0.5 && dx > 40));
      if (!node || reduced()) { if (go) onBack(); return; }
      node.style.transition = SETTLE;
      node.style.transform = go ? `translateX(${window.innerWidth}px)` : "";
      timer = window.setTimeout(() => {
        if (go) onBack();
        node.style.transition = ""; node.style.transform = "";
      }, go ? 260 : 450);
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
  }, [target, enabled, onBack]);
}

/**
 * Pull down at the top of a list to refresh it. The spinner is revealed by the
 * pull (moved with a transform, so the page never re-lays out), snaps to its
 * resting place past the threshold, and stays while the refresh runs.
 */
export function PullToRefresh({ enabled, onRefresh }: { enabled: boolean; onRefresh: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const spinner = useRef<HTMLSpanElement>(null);
  const busyRef = useRef(false);
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  const REST = 56, THRESHOLD = 64;

  useEffect(() => {
    if (!enabled) return;
    document.documentElement.classList.add("no-overscroll");
    let startY = 0, tracking = false, pull = 0;
    const paint = (y: number, animate: boolean) => {
      const b = box.current, sp = spinner.current; if (!b || !sp) return;
      const p = Math.min(1, y / THRESHOLD);
      b.style.transition = animate ? `transform 450ms ${SHEET_EASE}` : "none";
      b.style.transform = `translateY(${y - REST}px)`;
      sp.style.opacity = String(busyRef.current ? 1 : p);
      sp.style.transform = busyRef.current ? "" : `rotate(${p * 270}deg) scale(${0.6 + p * 0.4})`;
    };
    const start = (e: TouchEvent) => {
      if (!phone() || busyRef.current || window.scrollY > 0 || e.touches.length !== 1) return;
      if ((e.target as Element | null)?.closest("dialog, input, textarea, select, [contenteditable]")) return;
      tracking = true; startY = e.touches[0].clientY; pull = 0;
    };
    const move = (e: TouchEvent) => {
      if (!tracking) return;
      const dy = e.touches[0].clientY - startY;
      pull = dy > 0 && window.scrollY <= 0 ? rubberband(dy, 180) : 0;
      if (!reduced()) paint(pull, false);
    };
    const end = async () => {
      if (!tracking) return;
      tracking = false;
      if (pull >= THRESHOLD) {
        busyRef.current = true; setBusy(true); paint(REST, true);
        try { await refresh.current(); } finally { busyRef.current = false; setBusy(false); paint(0, true); }
      } else paint(0, true);
      pull = 0;
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    return () => {
      document.documentElement.classList.remove("no-overscroll");
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
  }, [enabled]);

  if (!enabled) return null;
  return (
    <div className="ptr" aria-hidden="true">
      <div className="ptr-box" ref={box}>
        <span className="ptr-spinner" ref={spinner} data-busy={busy} />
      </div>
      {busy && <span className="sr-only" role="status">Refreshing</span>}
    </div>
  );
}

/**
 * Drag a bottom sheet between its heights, or down to close it. Starts from the
 * top strip, or from the content when the content is already scrolled to its top.
 * Where the finger is heading (projected from its speed) picks the resting height.
 */
export function useSheetDrag(sheet: RefObject<HTMLElement | null>, handle: RefObject<HTMLElement | null>,
  canClose: boolean, close: () => void) {
  useEffect(() => {
    const h = handle.current, node = sheet.current; if (!h || !node) return;
    const speed = tracker();
    let startY = 0, lastY = 0, dragging = false, timer = 0, base = 0;
    const scroller = () => node.querySelector<HTMLElement>(".sheet-body");
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || !phone() || e.button !== 0) return;
      const target = e.target as Element;
      if (target.closest("button, a, input, select, textarea, [contenteditable]")) return;
      const inBody = !h.contains(target);
      if (inBody && (scroller()?.scrollTop ?? 0) > 0) return;
      window.clearTimeout(timer);
      dragging = true; startY = lastY = e.clientY; speed.reset(e.clientY, e.timeStamp);
      base = node.dataset.detent === "medium" ? node.offsetHeight * 0.45 : 0;
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      const dy = e.clientY - startY;
      if (Math.abs(dy) > 6 && !node.hasPointerCapture?.(e.pointerId)) { try { node.setPointerCapture(e.pointerId); } catch { /* gone */ } }
      lastY = e.clientY; speed.add(e.clientY, e.timeStamp);
      const y = base + dy;
      node.style.transition = "none";
      node.style.transform = `translateY(${y < 0 ? rubberband(y, 60) : canClose ? y : rubberband(y, 120)}px)`;
    };
    const up = () => {
      if (!dragging) return;
      dragging = false;
      const v = speed.velocity();
      const projected = base + (lastY - startY) + v * 180;
      const height = node.offsetHeight;
      node.style.transition = SETTLE;
      if (canClose && projected > height * 0.7) {
        node.style.transform = "translateY(100%)";
        timer = window.setTimeout(() => { close(); node.style.transition = ""; node.style.transform = ""; delete node.dataset.detent; }, 300);
      } else if (projected > height * 0.25 && height > window.innerHeight * 0.6) {
        node.dataset.detent = "medium";
        node.style.transform = `translateY(${height * 0.45}px)`;
      } else {
        delete node.dataset.detent;
        node.style.transform = "";
        timer = window.setTimeout(() => { node.style.transition = ""; }, 450);
      }
    };
    node.addEventListener("pointerdown", down);
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", up);
    return () => {
      window.clearTimeout(timer);
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("pointercancel", up);
    };
  }, [sheet, handle, canClose, close]);
}

/**
 * Press and hold a session row to open its menu, as in iOS. Opens the row's own
 * "More for …" button, so the menu, its focus handling and its sheet are the same
 * as a tap on that button. Moving the finger more than a few pixels cancels it.
 */
export function useLongPressMenus(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let timer = 0, startX = 0, startY = 0, row: HTMLElement | null = null;
    const cancel = () => { window.clearTimeout(timer); row?.removeAttribute("data-holding"); row = null; };
    const start = (e: TouchEvent) => {
      if (!phone() || e.touches.length !== 1) return;
      const target = e.target as Element;
      if (target.closest("button, input, select, textarea, dialog")) return;
      const found = target.closest<HTMLElement>("li, article");
      const trigger = found?.querySelector<HTMLButtonElement>('button[aria-label^="More for"]');
      if (!found || !trigger) return;
      row = found; startX = e.touches[0].clientX; startY = e.touches[0].clientY;
      row.setAttribute("data-holding", "");
      timer = window.setTimeout(() => {
        const held = row; cancel();
        if (!held) return;
        // Swallow the click the release would otherwise send to the row's link.
        const block = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); };
        held.addEventListener("click", block, { capture: true, once: true });
        window.setTimeout(() => held.removeEventListener("click", block, { capture: true }), 600);
        navigator.vibrate?.(10);
        trigger.click();
      }, 450);
    };
    const move = (e: TouchEvent) => {
      if (row && Math.hypot(e.touches[0].clientX - startX, e.touches[0].clientY - startY) > 8) cancel();
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", cancel);
    window.addEventListener("touchcancel", cancel);
    window.addEventListener("scroll", cancel, { passive: true });
    return () => {
      cancel();
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", cancel);
      window.removeEventListener("touchcancel", cancel);
      window.removeEventListener("scroll", cancel);
    };
  }, [enabled]);
}
