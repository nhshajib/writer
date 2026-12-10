import { PRO_PRICE } from "@/lib/site";
import { PLAN_LIMITS as SERVER_PLAN_LIMITS, type PlanTier } from "../../supabase/functions/_shared/limits";

export type PaidPlan = Exclude<PlanTier, "free">;

/**
 * The lowest plan that includes each gated feature, so every lock in the app names the right plan.
 * The server enforces the same rules (supabase/functions/_shared/limits.ts, plan.ts, drips/index.ts).
 */
export const FEATURE_PLAN = {
  unlimitedWords: "day_pass",
  writingHours: "day_pass",
  writingBlocks: "day_pass",
  drafting: "pro",
  typingSpeed: "pro",
  customPace: "pro",
  presets: "pro",
  revisionPass: "pro",
  startLater: "pro",
  headingPlacement: "pro",
  import: "pro",
  pausedEdit: "pro",
  playback: "pro",
} as const satisfies Record<string, PaidPlan>;
export type Feature = keyof typeof FEATURE_PLAN;

const RANK: Record<PlanTier, number> = { free: 0, day_pass: 1, pro: 2 };
export const PLAN_NAME: Record<PlanTier, string> = { free: "Free", day_pass: "Day Pass", pro: "Pro" };

/** Whether `plan` includes everything `required` does. */
export function includes(plan: PlanTier, required: PlanTier): boolean {
  return RANK[plan] >= RANK[required];
}

/** Whether `plan` includes `feature`. */
export function canUse(plan: PlanTier, feature: Feature): boolean {
  return includes(plan, FEATURE_PLAN[feature]);
}

/** The lowest plan whose longest session fits `minutes`. */
export function planForMinutes(minutes: number): PlanTier {
  return (["free", "day_pass", "pro"] as const).find((p) => SERVER_PLAN_LIMITS[p].maxDurationSeconds >= minutes * 60) ?? "pro";
}

/**
 * What each plan includes, in one place so the homepage, pricing page and app say the same thing.
 * The numbers match PLAN_LIMITS (lib/dashboard.tsx) and the server (supabase/functions/_shared/limits.ts).
 */
export const FREE_FEATURES = [
  "250 words a day",
  "Sessions up to 60 minutes",
  "Natural and Steady rhythms, ready to use",
  "Paste formatted text without Markdown",
  "Single words or random groups, sentence pauses and accessibility tools",
];

export const PRO_FEATURES = [
  "Unlimited words",
  "Sessions up to a week, 3 at once",
  "Drafting rhythm with occasional corrected mistakes",
  "Adjustable cadence: 20–150 WPM with timing variation",
  "Neighbor-key typos: temporary letter slips, automatically corrected",
  "False starts: temporary wrong words, deleted and replaced",
  "Natural breaks: short sentence pauses with adjustable variation",
  "Custom longer breaks up to 8 hours",
  "Insert under a heading (Google Docs)",
  "Import .docx, .md and .txt files",
  "Edit remaining text and settings while paused",
  "Saved pace presets",
  "Writing hours in your time zone",
  "Custom writing blocks with breaks up to 8 hours",
  "Optional final revision pass (exact approved text restored)",
  "Read-only session playback",
  "Priority worker dispatch",
  "Start sessions later",
  "Priority email support",
];

/** Day Pass, one-line facts used by the app (billing page, upgrade sheet). */
export const DAY_PASS_FEATURES = ["$3.99 once · no renewal", "24 hours from payment confirmation", "Unlimited words · one active session", "Sessions up to 24 hours, within remaining access", "Writing hours, custom writing blocks and priority dispatch", "Natural and Steady rhythms, formatted paste and activity log"];

/** What every plan includes, so the comparison table only lists real differences. */
export const EVERY_PLAN = [
  "Google Docs and Microsoft Word",
  "Formatted paste: headings, bold, lists, alignment, highlights",
  "Natural and Steady rhythms",
  "Word, word-group or sentence entry",
  "Continue an existing Google Doc",
  "Runs in the cloud while you're away (Google Docs)",
  "Pause, resume and stop any time",
  "Activity log with download",
  "Every accessibility feature",
];

export type CompareRow = { feature: string; free: string; day: string; pro: string };

/** The pricing comparison: only rows where the plans differ, grouped. */
export const PLAN_COMPARISON: { group: string; rows: CompareRow[] }[] = [
  { group: "Limits", rows: [
    { feature: "Words", free: "250 a day", day: "Unlimited for 24 hours", pro: "Unlimited" },
    { feature: "Longest session", free: "60 minutes", day: "24 hours", pro: "1 week" },
    { feature: "Documents in progress at once", free: "1", day: "1", pro: "3" },
    { feature: "Access", free: "Ongoing", day: "24 hours · never renews", pro: "While subscribed" },
  ] },
  { group: "Scheduling", rows: [
    { feature: "Writing hours in your time zone", free: "—", day: "Yes", pro: "Yes" },
    { feature: "Writing blocks and long breaks", free: "—", day: "Yes", pro: "Yes" },
    { feature: "Start a session later", free: "—", day: "—", pro: "Yes" },
    { feature: "Queue", free: "Standard", day: "Priority", pro: "Priority" },
  ] },
  { group: "Rhythm and realism", rows: [
    { feature: "Drafting rhythm", free: "—", day: "—", pro: "Yes" },
    { feature: "Typing speed", free: "Set by rhythm", day: "Set by rhythm", pro: "20–150 WPM" },
    { feature: "Natural breaks after sentences", free: "Included in Natural rhythm", day: "Included in Natural rhythm", pro: "Fully adjustable" },
    { feature: "Neighbor-key typos and false starts", free: "—", day: "—", pro: "Adjustable, always corrected" },
    { feature: "Final revision pass", free: "—", day: "—", pro: "Yes" },
  ] },
  { group: "Control", rows: [
    { feature: "Insert under a heading (Google Docs)", free: "—", day: "—", pro: "Yes" },
    { feature: "Import .docx, .md and .txt", free: "—", day: "—", pro: "Yes" },
    { feature: "Edit text and settings while paused", free: "—", day: "—", pro: "Yes" },
    { feature: "Saved pace presets", free: "—", day: "—", pro: "Yes" },
    { feature: "Session playback", free: "—", day: "—", pro: "Yes" },
    { feature: "Email support", free: "Standard", day: "Standard", pro: "Priority" },
  ] },
];

export const PRO_PRICE_LINE = `${PRO_PRICE.year.amount}/month billed yearly, or ${PRO_PRICE.month.amount} monthly`;
