/** The private dashboard's address. Not linked anywhere; access is still decided by the server. */
export const ADMIN_PATH = "/app/lantern-89e4ae86/";

// Types and formatting for the private admin dashboard (app/app/lantern-89e4ae86). Data comes from the
// `admin` Edge Function, which answers only accounts listed in public.admins.

export type PlanLabel = "free" | "day_pass" | "trial" | "pro" | "past_due" | "canceled";

export interface AdminOverview {
  generated_at: string;
  users: { total: number; new_today: number; new_7d: number; new_30d: number };
  active: { today: number; d7: number; d30: number; typed_today: number; words_today: number; words_30d: number };
  plans: Record<"free" | "canceled" | "day_pass" | "trial" | "pro" | "pro_monthly" | "pro_yearly" | "past_due" | "cancelling", number>;
  revenue: { mrr_estimate: number; day_passes_30d: number; day_pass_revenue_30d: number; trials_started: number; trials_converted: number };
  sessions: { running: number; paused: number; needs_attention: number; failed_7d: number; late: number };
  worker: { last_tick_at: string | null; last_cleanup_at: string | null } | null;
  funnel: { signed_up: number; connected: number; started: number; finished: number; checkout: number; paid: number };
  marketing_opt_in: number;
  series: { day: string; signups: number; active: number; words: number }[];
}

export interface AdminUserRow {
  id: string;
  email: string | null;
  provider: string;
  created_at: string;
  last_sign_in_at: string | null;
  last_seen_at: string | null;
  label: PlanLabel;
  subscription_interval: string | null;
  subscription_cancel_at_period_end: boolean | null;
  day_pass_expires_at: string | null;
  country: string | null;
  marketing_opt_in: boolean | null;
  sessions_started: number | null;
  sessions_finished: number | null;
  words_written_total: number | null;
  used_today: boolean;
  days_7: number;
  days_30: number;
  words_30d: number;
}

export interface AdminSession {
  id: string;
  user_id?: string;
  email?: string;
  document_title: string | null;
  provider: string;
  status: string;
  attention: string | null;
  word_count: number;
  chunks_written: number;
  total_chunks: number;
  mode: string | null;
  created_at: string;
  updated_at?: string;
  completed_at: string | null;
  deadline_at: string | null;
  last_error: string | null;
}

export interface AdminUserDetail {
  user: { id: string; email: string | null; provider: string; created_at: string; last_sign_in_at: string | null; email_confirmed_at: string | null };
  profile: null | {
    label: PlanLabel;
    subscription_status: string | null;
    subscription_interval: string | null;
    subscription_period_end: string | null;
    subscription_cancel_at_period_end: boolean | null;
    stripe_customer_id: string | null;
    day_pass_expires_at: string | null;
    last_seen_at: string | null;
    country: string | null;
    time_zone: string | null;
    marketing_opt_in: boolean | null;
    words_used_today: number;
    sessions_started: number;
    sessions_finished: number;
    words_written_total: number;
    first_session_at: string | null;
    first_finished_at: string | null;
    agreed_terms_at: string | null;
    eligibility_blocked: boolean;
  };
  connections: { provider: string; account_email: string | null; created_at: string }[];
  sessions: AdminSession[];
  notifications: { kind: string; title: string; created_at: string; email_sent_at: string | null; read_at: string | null }[];
  activity: { day: string; active: boolean; words: number }[];
  day_passes: { activated_at: string; expires_at: string; refunded_at: string | null }[];
  trial_claimed_at: string | null;
}

export const PLAN_FILTERS: { value: string; label: string }[] = [
  { value: "all", label: "All plans" },
  { value: "paying", label: "Paying (any)" },
  { value: "free", label: "Free" },
  { value: "trial", label: "On trial" },
  { value: "pro", label: "Pro" },
  { value: "day_pass", label: "Day Pass active" },
  { value: "past_due", label: "Payment failed" },
  { value: "canceled", label: "Cancelled" },
];

export const ACTIVE_FILTERS: { value: string; label: string }[] = [
  { value: "any", label: "Any activity" },
  { value: "today", label: "Active today" },
  { value: "7d", label: "Active in 7 days" },
  { value: "30d", label: "Active in 30 days" },
  { value: "inactive30", label: "Inactive 30+ days" },
  { value: "never_session", label: "Never started a session" },
];

export const SORTS: { value: string; label: string }[] = [
  { value: "joined", label: "Newest first" },
  { value: "last_seen", label: "Last active" },
  { value: "words", label: "Most words" },
  { value: "sessions", label: "Most sessions" },
];

export function planBadge(label: PlanLabel, interval?: string | null): { text: string; tone: string } {
  switch (label) {
    case "pro": return { text: interval === "year" ? "Pro yearly" : interval === "month" ? "Pro monthly" : "Pro", tone: "badge-green" };
    case "trial": return { text: "Trial", tone: "badge-amber" };
    case "day_pass": return { text: "Day Pass", tone: "badge-blue" };
    case "past_due": return { text: "Payment failed", tone: "badge-red" };
    case "canceled": return { text: "Cancelled", tone: "" };
    default: return { text: "Free", tone: "" };
  }
}

const PROVIDERS: Record<string, string> = { google: "Google", discord: "Discord", email: "Email" };
export const providerLabel = (p: string) => PROVIDERS[p] ?? p;

/** "just now", "5 min ago", "3 h ago", "2 days ago", then a date. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "Never";
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) {
    const d = Math.floor(s / 86400);
    return `${d} day${d === 1 ? "" : "s"} ago`;
  }
  return shortDate(iso);
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export const num = (n: number | null | undefined) => (n ?? 0).toLocaleString();
export const money = (n: number | null | undefined) =>
  (n ?? 0).toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
export const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

/** Spreadsheet-safe CSV (cells starting with = + - @ are prefixed so they can't run as formulas). */
export function toCsv(rows: AdminUserRow[]): string {
  const head = ["email", "provider", "plan", "joined", "last_sign_in", "last_active", "used_today", "active_days_7", "active_days_30",
    "sessions", "finished", "words_30d", "words_total", "country", "marketing_opt_in"];
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((r) => [r.email, r.provider, planBadge(r.label, r.subscription_interval).text, r.created_at, r.last_sign_in_at,
    r.last_seen_at, r.used_today ? "yes" : "no", r.days_7, r.days_30, r.sessions_started, r.sessions_finished, r.words_30d,
    r.words_written_total, r.country, r.marketing_opt_in ? "yes" : "no"].map(cell).join(","));
  return [head.join(","), ...lines].join("\n");
}
