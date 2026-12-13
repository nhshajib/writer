"use client";

import Link from "next/link";
import { Logo } from "@/components/Logo";
import { useTheme } from "@/lib/theme";

const ICON = { width: 21, height: 21, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", strokeWidth: 1.7, "aria-hidden": true } as const;

/** The homepage masthead: section links, the centred name, Questions, Sign in and the theme switch. */
export function HomeHeader() {
  const [theme, setTheme] = useTheme();
  const dark = theme === "dark" ||
    (theme === "system" && typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const label = dark ? "Use light mode" : "Use dark mode";
  return (
    <header className="wrap">
      <nav aria-label="Main"><a href="#how">How it works</a><a href="#pricing">Pricing</a></nav>
      <a className="hw-brand" href="#top" aria-label="TypeWit home"><span className="mark-space" aria-hidden="true"><Logo className="mark" /></span>TypeWit</a>
      <div className="utility">
        <a href="#questions">Questions</a>
        <Link href="/login/">Sign in</Link>
        <button className="theme" type="button" aria-label={label} title={label} onClick={() => setTheme(dark ? "light" : "dark")}>
          {dark
            ? <svg className="hw-icon" {...ICON}><circle cx="12" cy="12" r="4" /><path d="M12 1.8v2M12 20.2v2M4.8 4.8l1.4 1.4m11.6 11.6 1.4 1.4M1.8 12h2M20.2 12h2M4.8 19.2l1.4-1.4M17.8 6.2l1.4-1.4" /></svg>
            : <svg className="hw-icon" {...ICON}><path d="M20.4 14A8.6 8.6 0 0 1 10 3.5 8.75 8.75 0 1 0 20.4 14Z" /></svg>}
        </button>
      </div>
    </header>
  );
}
