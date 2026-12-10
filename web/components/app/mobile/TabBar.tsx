"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/Icons";

const TABS = [
  { href: "/app/", label: "Home", icon: Icon.home, match: (p: string) => p === "/app" },
  { href: "/app/sessions/", label: "Sessions", icon: Icon.list, match: (p: string) => p === "/app/sessions" || p === "/app/session" },
  { href: "/app/documents/", label: "Documents", icon: Icon.doc, match: (p: string) => p === "/app/documents" },
  {
    href: "/app/account/",
    label: "Account",
    icon: Icon.user,
    match: (p: string) => p === "/app/account" || p === "/app/settings" || p.startsWith("/app/billing") || p === "/app/connections",
  },
];

/** The four places on a phone plus New session in the middle, where the thumb rests, always in the same order. */
export function TabBar({ needsYou }: { needsYou: number }) {
  const path = usePathname().replace(/\/$/, "") || "/";
  const tabs = TABS.map(({ href, label, icon: TabIcon, match }) => (
          <li key={href}>
            <Link href={href} aria-current={match(path) ? "page" : undefined}
              onClick={(e) => {
                // Tapping the tab you are on scrolls back to the top, as in iOS.
                if (!match(path)) return;
                e.preventDefault();
                window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
              }}>
              <span className="tab-icon"><TabIcon />{href === "/app/" && needsYou > 0 && <span className="tab-dot" aria-hidden="true" />}</span>
              <span>{label}</span>
              {href === "/app/" && needsYou > 0 && <span className="sr-only"> ({needsYou} need{needsYou === 1 ? "s" : ""} you)</span>}
            </Link>
          </li>
  ));
  return (
    <nav className="tab-bar" aria-label="Main">
      <ul>
        {tabs.slice(0, 2)}
        <li className="tab-new">
          <Link href="/app/new/" aria-label="New session">
            <span className="tab-icon" aria-hidden="true"><Icon.plus /></span>
            <span aria-hidden="true">New</span>
          </Link>
        </li>
        {tabs.slice(2)}
      </ul>
    </nav>
  );
}
