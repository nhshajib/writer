"use client";

import Link from "next/link";
import { Skeleton } from "@/components/app/Skeleton";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { PullToRefresh, useLongPressMenus, useSwipeBack } from "@/components/app/mobile/Gestures";
import { CommandPalette } from "@/components/app/CommandPalette";
import { TabBar } from "@/components/app/mobile/TabBar";
import { NotificationBell } from "@/components/app/NotificationBell";
import { UserMenu } from "@/components/app/UserMenu";
import { AgreementGate } from "@/components/dashboard/AgreementGate";
import { Icon } from "@/components/Icons";
import { Logo, Wordmark } from "@/components/Logo";
import { ToastProvider } from "@/components/Toast";
import { UpgradeProvider } from "@/components/app/UpgradeSheet";
import { PlanEndingReminder } from "@/components/app/PlanReminders";
import { DashboardProvider, needsYouOf, PLAN_LIMITS, useDashboardLoader } from "@/lib/dashboard";
import { supabase } from "@/lib/supabase";
import { CURRENT_TERMS_VERSION } from "@/lib/terms";

const MAIN_NAV = [
  { href: "/app", label: "Home", icon: Icon.home },
  { href: "/app/sessions", label: "Sessions", icon: Icon.list },
  { href: "/app/documents", label: "Documents", icon: Icon.doc },
];
const ACCOUNT_NAV = [
  { href: "/app/connections", label: "Connected accounts", icon: Icon.user },
  { href: "/app/billing", label: "Plan & usage", icon: Icon.card },
  { href: "/app/settings", label: "Settings", icon: Icon.gear },
];

/** The signed-in app: a quiet sidebar (a drawer on phones), a top bar with search, updates and New session, and the page. */
export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname().replace(/\/$/, "") || "/";
  const router = useRouter();
  const { session, state, value } = useDashboardLoader();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);

  // Close the drawer on navigation and with Escape; move focus sensibly.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    sidebar.current?.querySelector<HTMLElement>("a, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
      }
      // Keep Tab inside the open drawer; the page behind it is inert.
      if (e.key === "Tab" && sidebar.current) {
        const items = [...sidebar.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useScrollRestoration(pathname);
  const enter = usePageDirection(pathname);
  const pageRef = useRef<HTMLDivElement>(null);
  const backTo = BACK_TARGET[pathname];
  const goBack = useCallback(() => {
    if (window.history.length > 1) router.back(); else if (backTo) router.push(backTo);
  }, [router, backTo]);
  useSwipeBack(pageRef, Boolean(backTo), goBack);
  useLongPressMenus(pathname === "/app" || pathname === "/app/sessions");
  // Hold the new page's entrance on its first frame until it has finished its first render,
  // then let it play: the motion then starts smoothly instead of losing its first frames
  // to the work of drawing the page. A timer backs up the frames in case they never come.
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    let a = 0, b = 0, idle = 0;
    const go = () => { el.dataset.ready = ""; };
    // After two frames the page has painted; waiting for the next idle moment also lets its
    // first effects (data, focus, measuring) finish, so no stall lands on the moving frames.
    const ric = "requestIdleCallback" in window ? window.requestIdleCallback.bind(window) : undefined;
    a = requestAnimationFrame(() => { b = requestAnimationFrame(() => { if (ric) idle = ric(go, { timeout: 120 }); else idle = window.setTimeout(go, 48); }); });
    const t = window.setTimeout(go, 260);
    return () => {
      cancelAnimationFrame(a); cancelAnimationFrame(b); window.clearTimeout(t);
      if (ric) window.cancelIdleCallback(idle); else window.clearTimeout(idle);
    };
  }, [pathname]);
  // Show the small title in the top bar once the page's large title has scrolled away, as in iOS.
  useEffect(() => {
    const root = document.documentElement;
    const update = () => { if (window.scrollY > 48) root.dataset.scrolled = ""; else delete root.dataset.scrolled; };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => { window.removeEventListener("scroll", update); delete root.dataset.scrolled; };
  }, [pathname]);

  if (!session || state.status === "loading") {
    return <Skeleton label="Loading your dashboard…" />;
  }
  if (state.status === "error") {
    return (
      <main id="main" className="auth">
        <div className="auth-box" role="alert">
          <h1>Something went wrong</h1>
          <p className="sub">{state.message}</p>
          <div className="auth-form">
            <button type="button" className="btn btn-primary btn-block" onClick={() => window.location.reload()}>Try again</button>
            <Link className="btn btn-block" href="/support/">Get help</Link>
            <button type="button" className="link-btn" onClick={() => supabase().auth.signOut().then(() => router.push("/"))}>Sign out</button>
          </div>
        </div>
      </main>
    );
  }
  if (!value) return null;
  const needsAgreement = value.profile.agreed_terms_version !== CURRENT_TERMS_VERSION;
  const needsAge = !value.profile.age_confirmed_at;
  if (needsAgreement || needsAge) {
    return <AgreementGate needsAgreement={needsAgreement} needsAge={needsAge} onDone={(update) => value.setProfile(update)} />;
  }

  const isCurrent = (href: string) =>
    href === "/app"
      ? pathname === "/app"
      : pathname.startsWith(href) || (href === "/app/sessions" && pathname === "/app/session");
  const isPro = value.profile.plan === "pro";
  const limit = PLAN_LIMITS.free.dailyWords;
  const used = Math.min(value.wordsToday, limit);
  // The same sessions Home lists under "Needs your attention", so the badge and the list agree.
  const needsYou = needsYouOf(value.drips, Date.now()).length;
  // Creating a session is a focused flow: no tab bar, its own Back and Continue.
  const focused = pathname === "/app/new";
  const mobileTitle = pathname === "/app" ? "TypeWit"
    : pathname.startsWith("/app/billing") ? "Plan & usage"
    : pathname === "/app/new" ? "New session"
    : pathname === "/app/session" ? "Session"
    : pathname === "/app/connections" ? "Connected accounts"
    : pathname.split("/").at(-1)!.replace(/^./, c => c.toUpperCase());
  const parent = pathname === "/app/billing/manage" ? { href: "/app/billing/", label: "Plan & usage" }
    : ["/app/settings", "/app/billing", "/app/connections"].includes(pathname) ? { href: "/app/account/", label: "Account" }
    : null;

  const navItem = ({ href, label, icon: NavIcon }: (typeof MAIN_NAV)[number]) => (
    <li key={href}>
      <Link href={href} className="side-link" aria-current={isCurrent(href) ? "page" : undefined}>
        <NavIcon /><span>{label}</span>
        {href === "/app" && needsYou > 0 && <span className="count warn" aria-label={`${needsYou} need${needsYou === 1 ? "s" : ""} you`}>{needsYou}</span>}
      </Link>
    </li>
  );

  return (
    <DashboardProvider value={value}>
      <ToastProvider>
      <UpgradeProvider>
      <PlanEndingReminder />
      <div className="app">
        <div className="scrim" data-open={open} onClick={() => setOpen(false)} aria-hidden="true" />

        <aside id="sidebar" ref={sidebar} className="sidebar" data-open={open} aria-label="Dashboard">
          <Link href="/app" className="brand"><Logo /><Wordmark /></Link>
          <nav aria-label="Main">
            <p className="side-section" id="nav-work">Workspace</p>
            <ul className="side-nav" aria-labelledby="nav-work">{MAIN_NAV.map(navItem)}</ul>
            <p className="side-section" id="nav-account">Account</p>
            <ul className="side-nav" aria-labelledby="nav-account">{ACCOUNT_NAV.map(navItem)}</ul>
          </nav>

          <div className="side-foot">
            {value.profile.plan === "free" && (
              <Link href="/app/billing" className="usage-line">
                <span className="top"><span>Words today</span><span className="num">{used} / {limit}</span></span>
                <span className={`progress${used >= limit * 0.9 ? " warn" : ""}`} role="meter" aria-label="Words used today"
                  aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}>
                  <span style={{ width: `${Math.round((used / limit) * 100)}%` }} />
                </span>
                <span className="usage-cta">Free plan · Upgrade for no daily limit</span>
              </Link>
            )}
            <UserMenu />
          </div>
        </aside>

        <div className="app-body" inert={open}>
          <header className="app-top">
            <button ref={menuButton} type="button" className="icon-btn menu-btn" aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen(true)}>
              <Icon.menu /><span className="sr-only">Open menu</span>
            </button>
            <Link href="/app" className="brand top-brand"><Logo /><span className="sr-only">TypeWit home</span></Link>
            <span className="app-mobile-title" aria-hidden="true">{mobileTitle}</span>
            <CommandPalette />
            <div className="top-actions">
              <NotificationBell />
              <Link href="/app/new" className="btn btn-primary btn-sm top-new" aria-current={pathname === "/app/new" ? "page" : undefined}>
                <Icon.plus /><span>New session</span>
              </Link>
            </div>
          </header>
          <main id="main" className="app-main" tabIndex={-1} data-tabs={!focused}>
            <PullToRefresh enabled={pathname === "/app" || pathname === "/app/sessions"} onRefresh={value.refresh} />
            <div className="app-inner" ref={pageRef} key={pathname} data-enter={enter}>{parent && <Link className="mobile-parent-link" href={parent.href}><Icon.chevronRight />{parent.label}</Link>}{children}</div>
          </main>
          {!focused && <TabBar needsYou={needsYou} />}
        </div>
      </div>
      </UpgradeProvider>
      </ToastProvider>
    </DashboardProvider>
  );
}

/** Pages a phone user can swipe back from, and where Back goes when there is no history. */
const BACK_TARGET: Record<string, string> = {
  "/app/session": "/app/sessions/", "/app/new": "/app/", "/app/billing/manage": "/app/billing/",
  "/app/settings": "/app/account/", "/app/billing": "/app/account/", "/app/connections": "/app/account/",
};

/** How deep a page sits, so moving to a detail page reads as going forward and returning as going back. */
function depthOf(path: string) {
  if (path === "/app") return 0;
  if (path === "/app/session" || path === "/app/new" || path === "/app/billing/manage") return 2;
  return 1;
}

/** Set by the browser's Back and Forward buttons, read when the next page renders. */
let lastNavigationWasPop = false;
if (typeof window !== "undefined") window.addEventListener("popstate", () => { lastNavigationWasPop = true; });

type Direction = "forward" | "back" | "fade";

/**
 * Which way the page that just opened should arrive from: deeper pages slide in from the right,
 * going back slides in from the left, and switching between top-level pages only fades.
 * Worked out while rendering, so the new page's first frame is already the start of its motion.
 * Nothing animates on the first load.
 */
function usePageDirection(pathname: string): Direction | undefined {
  const [shown, setShown] = useState(pathname);
  const [direction, setDirection] = useState<Direction | undefined>(undefined);
  if (shown !== pathname) {
    const delta = depthOf(pathname) - depthOf(shown);
    setShown(pathname);
    setDirection(lastNavigationWasPop || delta < 0 ? "back" : delta > 0 ? "forward" : "fade");
    lastNavigationWasPop = false;
  }
  return direction;
}

/**
 * Returns to the same place in a list after going Back from a detail page.
 * Positions are kept per address for this tab only.
 */
function useScrollRestoration(pathname: string) {
  const back = useRef(false);
  useEffect(() => {
    const onPop = () => { back.current = true; };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    const key = `typewit:scroll:${pathname}${window.location.search}`;
    if (back.current) {
      back.current = false;
      const y = Number(sessionStorage.getItem(key) ?? 0);
      // Wait for the list to render before scrolling.
      if (y) requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
    }
    // Saved once scrolling pauses, not on every frame: storage writes block the main thread.
    let timer = 0;
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        try { sessionStorage.setItem(key, String(Math.round(window.scrollY))); } catch { /* storage blocked */ }
      }, 120);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); window.clearTimeout(timer); };
  }, [pathname]);
}
