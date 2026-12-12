"use client";

import type { Session } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { rememberAgeBlock } from "./age";
import { recordPendingAge, recordPendingAgreement } from "./googleAuth";
import { recordPendingMarketing } from "./marketing";
import { supabase } from "./supabase";
import { CURRENT_TERMS_VERSION } from "./terms";
import { ProfileRefreshGuard } from "./profileRefresh";
import type { Connection, Drip, InsertionUnit } from "./types";
import { effectivePlan, type PlanTier, PLAN_LIMITS as SERVER_PLAN_LIMITS } from "../../supabase/functions/_shared/limits";
import { useRequireSession } from "./useRequireSession";

export interface Profile {
  plan: PlanTier;
  day_pass_expires_at?: string | null;
  subscription_status: string | null;
  email_notifications: boolean;
  /** Per kind of update; missing until the column exists (treated as on). */
  email_on_completed?: boolean;
  email_on_attention?: boolean;
  agreed_terms_version: string | null;
  words_used_today: number;
  usage_date: string;
  /** Set once the country and month and year of birth passed the age check. */
  age_confirmed_at?: string | null;
  birth_year?: number | null;
  birth_month?: number | null;
  /** Pro: saved pacing settings (see set_pace_presets). */
  pace_presets?: PacePreset[];
  /** What New session starts from (see set_session_defaults); missing until the column exists. */
  session_defaults?: SessionDefaults;
  /** Settings preferences; all missing until their migration has run (then `prefs_ready` is true). */
  prefs_ready?: boolean;
  time_zone?: string | null;
  keep_finished_days?: 7 | 15 | 30;
  email_on_started?: boolean;
  email_on_expiring?: boolean;
  email_weekly?: boolean;
}

/** Starting values for New session, saved on the account. Every session is still checked against the plan. */
export interface SessionDefaults {
  writing_blocks?: import("../../supabase/functions/_shared/writingBlocks").WritingBlocks;
  rhythm?: "natural" | "steady" | "drafting";
  minutes?: number;
  word_grouping?: "random" | "single";
  unit?: InsertionUnit;
  /** "ask": open the document choice instead of assuming a new Google Doc. */
  target?: "new" | "ask";
  /** Pro Drafting: how many corrected mistakes. */
  mistakes?: "few" | "more";
  /** Default writing hours, in the profile's time zone. */
  work_window?: { start: string; end: string };
}

export interface PacePreset {
  name: string;
  timing: "duration" | "speed";
  /** Duration presets: the total time. */
  minutes?: number;
  pace: Record<string, unknown>;
}

export interface AppNotification {
  id: string;
  drip_id: string | null;
  kind: "drip_completed" | "drip_failed" | "drip_attention" | "drip_expiring";
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

/** Plan limits. The server enforces the same values (supabase/functions/_shared/limits.ts). */
export const PLAN_LIMITS = {
  free: { dailyWords: SERVER_PLAN_LIMITS.free.dailyWords!, maxMinutes: 60, activeSessions: 1 },
  day_pass: { dailyWords: null, maxMinutes: 24 * 60, activeSessions: 1 },
  pro: { dailyWords: null, maxMinutes: 7 * 24 * 60, activeSessions: 3 },
} as const;

export const ACTIVE_STATUSES = new Set(["scheduled", "running", "paused"]);

/** Sessions waiting on the person: paused with a problem, or stopped by an error in the last week. */
export function needsYouOf(drips: Drip[], now: number): Drip[] {
  return drips.filter((d) =>
    (d.status === "paused" && d.attention) || (d.status === "failed" && now - Date.parse(d.created_at) < 7 * 86_400_000));
}

interface DashboardData {
  session: Session;
  profile: Profile;
  connections: Connection[];
  drips: Drip[];
  notifications: AppNotification[];
  /** Words used today (UTC), as counted by the server. */
  wordsToday: number;
  displayName: string;
  refresh: () => Promise<void>;
  /** Mark optimistic edits pending, then acknowledge them after the write. */
  setProfile: (update: Partial<Profile>, options?: { pending?: boolean }) => void;
  markAllRead: () => Promise<void>;
  markRead: (id: string) => void;
}

const DashboardContext = createContext<DashboardData | null>(null);

export function useDashboard(): DashboardData {
  const value = useContext(DashboardContext);
  if (!value) throw new Error("useDashboard must be used inside the dashboard layout.");
  return value;
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; profile: Profile; connections: Connection[]; drips: Drip[]; notifications: AppNotification[] };

/**
 * Loads everything the dashboard shows, once, and keeps it fresh: realtime
 * for notifications and session events, plus a light poll while anything is active.
 */
export function useDashboardLoader() {
  const session = useRequireSession();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [profileGuard] = useState(() => new ProfileRefreshGuard<Profile>([
    "email_notifications", "email_on_completed", "email_on_attention", "session_defaults", "pace_presets",
    "time_zone", "keep_finished_days", "email_on_started", "email_on_expiring", "email_weekly",
    "agreed_terms_version", "age_confirmed_at", "birth_year", "birth_month",
  ]));

  useEffect(() => {
    profileGuard.reset();
    setState({ status: "loading" });
  }, [session?.user.id, profileGuard]);

  const refresh = useCallback(async () => {
    const snapshot = profileGuard.begin();
    try {
      await finishGoogleConnectReturn();
      const client = supabase();
      const [{ data: profile, error: profileError }, { data: defaults }, conns, list, { data: notes }, { data: prefs, error: prefsError }] = await Promise.all([
        client.from("profiles")
          .select("plan, day_pass_expires_at, subscription_status, email_notifications, email_on_completed, email_on_attention, agreed_terms_version, words_used_today, usage_date, age_confirmed_at, birth_year, birth_month, pace_presets")
          .maybeSingle(),
        // Read on its own, so the dashboard still loads where the session_defaults migration hasn't run yet.
        client.from("profiles").select("session_defaults").maybeSingle(),
        api<{ connections: Connection[] }>("drips/connections"),
        api<{ drips: Drip[] }>("drips"),
        client.from("notifications").select("id, drip_id, kind, title, body, read_at, created_at")
          .order("created_at", { ascending: false }).limit(20),
        // Also on its own, so the dashboard loads before the settings-preferences migration has run.
        client.from("profiles").select("time_zone, keep_finished_days, email_on_started, email_on_expiring, email_weekly").maybeSingle(),
      ]);
      if (!profileGuard.isCurrent(snapshot)) return;
      if (profileError) throw new Error(profileError.message);
      let current = (profile ?? {
        plan: "free", subscription_status: null, email_notifications: true, agreed_terms_version: null,
        words_used_today: 0, usage_date: "",
      }) as Profile;
      current = { ...current, plan: effectivePlan(current), session_defaults: (defaults as { session_defaults?: SessionDefaults } | null)?.session_defaults ?? {} };
      if (!prefsError && prefs) {
        const p = prefs as Partial<Profile>;
        current = {
          ...current,
          time_zone: p.time_zone ?? null,
          keep_finished_days: p.keep_finished_days ?? 15,
          email_on_started: p.email_on_started ?? false,
          email_on_expiring: p.email_on_expiring ?? true,
          email_weekly: p.email_weekly ?? false,
          prefs_ready: true,
        };
      }
      // Someone who ticked the agreement before social sign-in has it recorded now.
      if (current.agreed_terms_version !== CURRENT_TERMS_VERSION) {
        const recorded = await recordPendingAgreement();
        if (!profileGuard.isCurrent(snapshot)) return;
        if (recorded) {
          const update = { agreed_terms_version: CURRENT_TERMS_VERSION };
          profileGuard.record(update);
          current = { ...current, ...update };
        }
      }
      // Age answers given on the Join form before social sign-in.
      if (!current.age_confirmed_at) {
        const age = await recordPendingAge();
        if (!profileGuard.isCurrent(snapshot)) return;
        if (age === "too_young") {
          rememberAgeBlock();
          await client.auth.signOut();
          window.location.assign("/signup/");
          return;
        }
        if (age === "ok") {
          const update = { age_confirmed_at: new Date().toISOString() };
          profileGuard.record(update);
          current = { ...current, ...update };
        }
      }
      // A tick on the Join form for offers by email: recorded once the age is confirmed (adults only).
      void recordPendingMarketing(current).catch(() => { /* Retried on the next visit. */ });
      const reconciled = profileGuard.accept(current, snapshot);
      if (!reconciled) return;
      setState({
        status: "ready",
        profile: reconciled,
        connections: conns.connections,
        drips: list.drips,
        notifications: (notes ?? []) as AppNotification[],
      });
    } catch (e) {
      if (!profileGuard.isCurrent(snapshot)) return;
      setState({ status: "error", message: e instanceof Error ? e.message : "Couldn't load your dashboard." });
    }
  }, [profileGuard]);

  useEffect(() => {
    if (!session) return;
    refresh();
    const client = supabase();
    const channel = client
      .channel(`dashboard-${session.user.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, () => refresh())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "drip_events" }, () => refresh())
      .subscribe();
    return () => {
      client.removeChannel(channel);
    };
  }, [session, refresh]);

  // Coming back to the app (another tab, the phone waking up, back online): show the server's current state.
  useEffect(() => {
    if (!session) return;
    let last = Date.now();
    const revisit = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 5_000) return;
      last = Date.now();
      refresh();
    };
    document.addEventListener("visibilitychange", revisit);
    window.addEventListener("online", revisit);
    window.addEventListener("focus", revisit);
    return () => {
      document.removeEventListener("visibilitychange", revisit);
      window.removeEventListener("online", revisit);
      window.removeEventListener("focus", revisit);
    };
  }, [session, refresh]);

  const hasActive = state.status === "ready" && state.drips.some((d) => ACTIVE_STATUSES.has(d.status));
  const passExpiry = state.status === "ready" && state.profile.plan === "day_pass" ? state.profile.day_pass_expires_at : null;
  useEffect(() => {
    if (!passExpiry) return;
    const timer = setTimeout(refresh, Math.max(0, Math.min(2_147_000_000, Date.parse(passExpiry) - Date.now() + 250)));
    return () => clearTimeout(timer);
  }, [passExpiry, refresh]);
  useEffect(() => {
    if (!hasActive) return;
    const poll = setInterval(refresh, 30_000);
    return () => clearInterval(poll);
  }, [hasActive, refresh]);

  const value = useMemo<DashboardData | null>(() => {
    if (!session || state.status !== "ready") return null;
    const today = new Date().toISOString().slice(0, 10);
    const meta = session.user.user_metadata ?? {};
    const displayName = (meta.full_name || meta.name || session.user.email?.split("@")[0] || "there") as string;
    return {
      session,
      profile: state.profile,
      connections: state.connections,
      drips: state.drips,
      notifications: state.notifications,
      wordsToday: state.profile.usage_date === today ? state.profile.words_used_today : 0,
      displayName,
      refresh,
      setProfile: (update, options) => {
        profileGuard.record(update, options);
        setState((s) => (s.status === "ready" ? { ...s, profile: { ...s.profile, ...update } } : s));
      },
      markRead: (id) => {
        const now = new Date().toISOString();
        supabase().from("notifications").update({ read_at: now }).eq("id", id).then(() => undefined);
        setState((s) =>
          s.status === "ready"
            ? { ...s, notifications: s.notifications.map((n) => (n.id === id && !n.read_at ? { ...n, read_at: now } : n)) }
            : s
        );
      },
      markAllRead: async () => {
        const unread = state.notifications.filter((n) => !n.read_at).map((n) => n.id);
        if (unread.length === 0) return;
        const now = new Date().toISOString();
        await supabase().from("notifications").update({ read_at: now }).in("id", unread);
        setState((s) =>
          s.status === "ready"
            ? { ...s, notifications: s.notifications.map((n) => (n.read_at ? n : { ...n, read_at: now })) }
            : s
        );
      },
    };
  }, [session, state, refresh, profileGuard]);

  return { session, state, value };
}

export const DashboardProvider = DashboardContext.Provider;

/** Starts the "Connect Google Docs" flow and returns to `returnPath`. */
export async function connectGoogleDocs(returnPath = "/app/connections"): Promise<void> {
  const redirect = encodeURIComponent(`${window.location.origin}${returnPath}`);
  const verifier = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  sessionStorage.setItem("typewit-google-connect-verifier", verifier);
  const { url } = await api<{ url: string }>(`google-oauth-start?redirect_to=${redirect}&browser_challenge=${encodeURIComponent(challenge)}`);
  window.location.assign(url);
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function formatRelative(iso: string): string {
  const seconds = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 7 ? `${days} d ago` : formatDate(iso);
}

let googleReturn: Promise<void> | null = null;
/** Finish in the initiating tab only; erase the code fragment before API calls. */
function finishGoogleConnectReturn(): Promise<void> {
  if (googleReturn) return googleReturn;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const state = params.get("google_connect");
  const code = params.get("google_code");
  if (!state || !code) return Promise.resolve();
  const verifier = sessionStorage.getItem("typewit-google-connect-verifier");
  sessionStorage.removeItem("typewit-google-connect-verifier");
  const url = new URL(window.location.href);
  url.hash = "";
  window.history.replaceState(null, "", url.toString());
  googleReturn = (async () => {
    try {
      if (!verifier) throw new Error("Complete Google connect in the same browser tab that started it.");
      await api("google-oauth-callback", { method: "POST", body: { state, code, verifier } });
      url.searchParams.set("google", "connected");
    } catch (error) {
      url.searchParams.set("google", "error");
      url.searchParams.set("google_message", error instanceof Error ? error.message : "Google connect could not finish. Try again.");
    }
    window.history.replaceState(null, "", url.toString());
  })();
  return googleReturn;
}
