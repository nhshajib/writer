"use client";

import { useCallback, useEffect, useState } from "react";

/** Display preferences kept in this browser. They are applied before paint by THEME_SCRIPT. */
export const DISPLAY_KEY = "typewit.display";
export const SHORTCUTS_KEY = "typewit.shortcuts";

export interface DisplayPrefs {
  text: "default" | "large" | "xl";
  contrast: "default" | "more";
  motion: "device" | "reduce";
}
const DEFAULTS: DisplayPrefs = { text: "default", contrast: "default", motion: "device" };

export function readDisplay(): DisplayPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(DISPLAY_KEY) ?? "{}") as Partial<DisplayPrefs>;
    return {
      text: saved.text === "large" || saved.text === "xl" ? saved.text : "default",
      contrast: saved.contrast === "more" ? "more" : "default",
      motion: saved.motion === "reduce" ? "reduce" : "device",
    };
  } catch {
    return DEFAULTS;
  }
}

export function applyDisplay(prefs: DisplayPrefs) {
  const root = document.documentElement;
  if (prefs.text === "default") delete root.dataset.text; else root.dataset.text = prefs.text;
  if (prefs.contrast === "more") root.dataset.contrast = "more"; else delete root.dataset.contrast;
  if (prefs.motion === "reduce") root.dataset.motion = "reduce"; else delete root.dataset.motion;
}

export function useDisplayPrefs(): [DisplayPrefs, (change: Partial<DisplayPrefs>) => void] {
  const [prefs, setPrefs] = useState<DisplayPrefs>(DEFAULTS);
  useEffect(() => setPrefs(readDisplay()), []);
  const update = useCallback((change: Partial<DisplayPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...change };
      applyDisplay(next);
      try { localStorage.setItem(DISPLAY_KEY, JSON.stringify(next)); } catch { /* private mode: this visit only */ }
      return next;
    });
  }, []);
  return [prefs, update];
}

/** Single-key shortcuts (N, /, ?) can be turned off; Ctrl/⌘ K always works. */
export function shortcutsOn(): boolean {
  try { return localStorage.getItem(SHORTCUTS_KEY) !== "off"; } catch { return true; }
}
export function setShortcutsOn(on: boolean) {
  try { localStorage.setItem(SHORTCUTS_KEY, on ? "on" : "off"); } catch { /* ignore */ }
}
