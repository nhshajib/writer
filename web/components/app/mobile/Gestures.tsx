"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

/*
 * Touch gestures that make the phone dashboard behave like a native app.
 * All of them follow the finger 1:1, decide on release using distance and speed,
 * and settle with a spring. Nothing here runs for mouse or keyboard users,
 * and with reduced motion the movement is skipped (the action still happens).
 */

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches;
const SPRING = "transform 420ms cubic-bezier(0.22, 1, 0.36, 1)";

/** Resistance past a limit, so a pull slows down before it stops (no hard wall). */
export function rubberband(distance: number, limit: number) {
  return (distance * limit * 0.55) / (limit + 0.55 * Math.abs(distance));
}

/**
 * Swipe from the left edge to go back, as in iOS. The page follows the finger;
 * letting go past a third of the screen, or with a quick flick, goes back.
 */
export function useSwipeBack(target: RefObject<HTMLElement | null>, enabled: boolean, onBack: () => void) {
  useEffect(() => {
    if (!enabled) return;
    let startX = 0, startY = 0, lastX = 0, lastT = 0, velocity = 0, tracking = false, decided = false;
    const el = () => target.current;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!phone() || e.touches.length !== 1 || t.clientX > 24) return;
      tracking = true; decided = false; startX = lastX = t.clientX; startY = t.clientY; lastT = e.timeStamp; velocity = 0;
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
      const dt = Math.max(1, e.timeStamp - lastT);
      velocity = (t.clientX - lastX) / dt; lastX = t.clientX; lastT = e.timeStamp;
      const node = el(); if (!node || reduced()) return;
      node.style.transition = "none";
      node.style.transform = `translateX(${Math.max(0, dx)}px)`;
      node.style.boxShadow = "-12px 0 32px -12px rgba(0,0,0,0.25)";
    };
    const end = () => {
      if (!tracking) return;
      tracking = false;
      const node = el();
      const dx = lastX - startX;
      const go = decided && (dx > window.innerWidth / 3 || (velocity > 0.5 && dx > 40));
      if (!node) { if (go) onBack(); return; }
      node.style.transition = SPRING;
      if (go) {
        node.style.transform = `translateX(${window.innerWidth}px)`;
        window.setTimeout(() => { onBack(); node.style.transition = ""; node.style.transform = ""; node.style.boxShadow = ""; }, 180);
      } else {
        node.style.transform = "";
        window.setTimeout(() => { node.style.transition = ""; node.style.boxShadow = ""; }, 420);
      }
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
  }, [target, enabled, onBack]);
}

/**
 * Pull down at the top of a list to refresh it. Shows a spinner that follows the pull,
 * then stays while the refresh runs.
 */
export function PullToRefresh({ enabled, onRefresh }: { enabled: boolean; onRefresh: () => Promise<unknown> }) {
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const state = useRef({ startY: 0, tracking: false, pull: 0 });
  const THRESHOLD = 72;

  useEffect(() => {
    if (!enabled) return;
    const s = state.current;
    const start = (e: TouchEvent) => {
      if (!phone() || busy || window.scrollY > 0 || e.touches.length !== 1) return;
      if ((e.target as Element | null)?.closest("dialog, input, textarea, [contenteditable]")) return;
      s.tracking = true; s.startY = e.touches[0].clientY; s.pull = 0;
    };
    const move = (e: TouchEvent) => {
      if (!s.tracking) return;
      const dy = e.touches[0].clientY - s.startY;
      if (dy <= 0 || window.scrollY > 0) { s.pull = 0; setPull(0); return; }
      s.pull = rubberband(dy, 160);
      setPull(s.pull);
    };
    const end = async () => {
      if (!s.tracking) return;
      s.tracking = false;
      if (s.pull >= THRESHOLD * 0.75) {
        setBusy(true); setPull(THRESHOLD * 0.75);
        try { await onRefresh(); } finally { setBusy(false); setPull(0); }
      } else setPull(0);
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end);
    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
    };
  }, [enabled, onRefresh, busy]);

  if (!enabled) return null;
  const progress = Math.min(1, pull / (THRESHOLD * 0.75));
  return (
    <div className="ptr" aria-hidden={!busy} data-active={pull > 0 || busy}
      style={{ height: pull, transition: state.current.tracking ? "none" : "height 380ms cubic-bezier(0.22, 1, 0.36, 1)" }}>
      <span className="ptr-spinner" data-busy={busy} style={{ opacity: progress, transform: `rotate(${progress * 270}deg) scale(${0.6 + progress * 0.4})` }} />
      {busy && <span className="sr-only" role="status">Refreshing</span>}
    </div>
  );
}

/** Drag a bottom sheet down to close it. Below the threshold it springs back. */
export function useSheetDrag(sheet: RefObject<HTMLElement | null>, handle: RefObject<HTMLElement | null>, canClose: boolean, close: () => void) {
  useEffect(() => {
    const h = handle.current; if (!h) return;
    let startY = 0, lastY = 0, lastT = 0, v = 0, dragging = false;
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || !phone()) return;
      dragging = true; startY = lastY = e.clientY; lastT = e.timeStamp; v = 0;
      h.setPointerCapture(e.pointerId);
    };
    const moveH = (e: PointerEvent) => {
      if (!dragging) return;
      const node = sheet.current; if (!node) return;
      v = (e.clientY - lastY) / Math.max(1, e.timeStamp - lastT); lastY = e.clientY; lastT = e.timeStamp;
      const dy = e.clientY - startY;
      node.style.transition = "none";
      node.style.transform = `translateY(${dy > 0 ? (canClose ? dy : rubberband(dy, 120)) : rubberband(dy, 60)}px)`;
    };
    const up = () => {
      if (!dragging) return;
      dragging = false;
      const node = sheet.current; if (!node) return;
      const dy = lastY - startY;
      node.style.transition = SPRING;
      if (canClose && (dy > 120 || (v > 0.6 && dy > 30))) {
        node.style.transform = "translateY(100%)";
        window.setTimeout(() => { close(); node.style.transition = ""; node.style.transform = ""; }, 200);
      } else {
        node.style.transform = "";
        window.setTimeout(() => { node.style.transition = ""; }, 420);
      }
    };
    h.addEventListener("pointerdown", down);
    h.addEventListener("pointermove", moveH);
    h.addEventListener("pointerup", up);
    h.addEventListener("pointercancel", up);
    return () => {
      h.removeEventListener("pointerdown", down);
      h.removeEventListener("pointermove", moveH);
      h.removeEventListener("pointerup", up);
      h.removeEventListener("pointercancel", up);
    };
  }, [sheet, handle, canClose, close]);
}
