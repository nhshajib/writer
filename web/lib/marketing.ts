import { isMinor } from "./billing";
import type { Profile } from "./dashboard";
import { supabase } from "./supabase";

/**
 * Marketing email consent. Off unless the person ticks it; adults only (the database refuses
 * under-18s too); every change is logged on the server. Separate from session notifications.
 */

const PENDING_KEY = "typewit.pendingMarketing";

/** Remembers a tick on the Join form until the account exists and its age is confirmed. */
export function rememberMarketingChoice(optIn: boolean): void {
  try {
    if (optIn) localStorage.setItem(PENDING_KEY, "1");
    else localStorage.removeItem(PENDING_KEY);
  } catch { /* Browser storage is optional: the person can opt in from Settings instead. */ }
}

function forgetPending(): void {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch { /* ignore */ }
}

/**
 * Records the Join-form choice once the age is confirmed: adults are opted in, anyone under 18
 * never is (the choice is dropped). Kept for a later visit if the server can't record it yet.
 */
let recording: Promise<void> | null = null;

export function recordPendingMarketing(profile: Pick<Profile, "age_confirmed_at" | "birth_year" | "birth_month">): Promise<void> {
  // The dashboard can load twice at once: record the choice only once.
  recording ??= recordOnce(profile).finally(() => { recording = null; });
  return recording;
}

async function recordOnce(profile: Pick<Profile, "age_confirmed_at" | "birth_year" | "birth_month">): Promise<void> {
  let pending: boolean;
  try {
    pending = localStorage.getItem(PENDING_KEY) === "1";
  } catch {
    return;
  }
  if (!pending || !profile.age_confirmed_at) return;
  if (profile.birth_year == null || profile.birth_month == null || isMinor(profile)) {
    forgetPending();
    return;
  }
  const { error } = await supabase().rpc("set_marketing_consent", { opt_in: true, change_source: "signup" });
  if (!error) forgetPending();
}

/** The current choice, or null where it can't be read (for example before the feature is live). */
export async function loadMarketingConsent(): Promise<boolean | null> {
  const { data, error } = await supabase().from("profiles").select("marketing_opt_in").maybeSingle();
  const value = (data as { marketing_opt_in?: unknown } | null)?.marketing_opt_in;
  return error || typeof value !== "boolean" ? null : value;
}

/** Saves the choice from Settings. Throws with a readable message. */
export async function saveMarketingConsent(optIn: boolean): Promise<void> {
  const { error } = await supabase().rpc("set_marketing_consent", { opt_in: optIn, change_source: "settings" });
  if (error) {
    throw new Error(/adults only/i.test(error.message)
      ? "Offers by email are only for adults (18 or over)."
      : "Couldn't save your email choice. Please try again.");
  }
}
