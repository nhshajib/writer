"use client";

import { useCallback, useEffect, useState } from "react";
import { THEME_COLORS, THEME_KEY as KEY } from "./themeScript";

export type Theme = "light" | "dark" | "system";

function readSaved(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "dark" || saved === "system") return saved;
  } catch { /* storage unavailable: light */ }
  return "light";
}

/** Applies a choice to the page: the data-theme attribute and the browser-bar colour. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.getElementById("tw-theme-color")?.setAttribute("content", dark ? THEME_COLORS.dark : THEME_COLORS.light);
}

/** The person's Light / Dark / Automatic choice, kept in this browser. Light is the default. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>("light");

  useEffect(() => {
    const saved = readSaved();
    setThemeState(saved);
    applyTheme(saved);
    // Keep the browser bar in step when the device switches while on Automatic.
    if (saved !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    applyTheme(next);
    try {
      localStorage.setItem(KEY, next);
    } catch { /* storage unavailable: the choice lasts for this page */ }
  }, []);

  return [theme, setTheme];
}
