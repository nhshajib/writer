"use client";

import { Icon } from "@/components/Icons";
import { useTheme } from "@/lib/theme";

/** A small Light/Dark switch for public pages. The full choice, with Automatic, is in Account. */
export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const dark = theme === "dark";
  return (
    <button type="button" className="theme-toggle" aria-pressed={dark} onClick={() => setTheme(dark ? "light" : "dark")}>
      {dark ? <Icon.sun /> : <Icon.moon />}
      <span>{dark ? "Light mode" : "Dark mode"}</span>
    </button>
  );
}
