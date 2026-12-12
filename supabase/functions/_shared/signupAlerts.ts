import { adminClient } from "./env.ts";
import { emailConfigFromEnv, type EmailMessage, sendEmail } from "./notify.ts";
import { sendPush } from "./push.ts";

export interface Signup {
  user_id: string;
  email: string | null;
  provider: string;
  created_at: string;
}

const BATCH = 50;
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const PROVIDER: Record<string, string> = { google: "Google", discord: "Discord", email: "email and password" };
export const providerName = (p: string) => PROVIDER[p] ?? p;

/** One email for everyone who signed up since the last tick. */
export function signupEmail(signups: Signup[], more: number, appUrl?: string): EmailMessage {
  const total = signups.length + more;
  const subject = total === 1 ? `New sign-up: ${signups[0].email ?? "no email"}` : `${total} new sign-ups on TypeWit`;
  const time = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const lines = signups.map((s) => `${s.email ?? "(no email)"} · ${providerName(s.provider)} · ${time(s.created_at)}`);
  if (more > 0) lines.push(`…and ${more} more.`);
  const footer = "You get this because ADMIN_ALERT_EMAIL is set in the Supabase function secrets.";
  const text = [...lines, ...(appUrl ? [`TypeWit: ${appUrl}`] : []), footer].join("\n\n");
  const html = `<p>${lines.map(escapeHtml).join("<br>")}</p>` +
    (appUrl ? `<p><a href="${escapeHtml(appUrl)}">Open TypeWit</a></p>` : "") +
    `<p style="color:#666;font-size:13px">${escapeHtml(footer)}</p>`;
  return { subject, text, html };
}

/**
 * Tells the site owner about new accounts: an email to ADMIN_ALERT_EMAIL and, when that address
 * has a TypeWit account with browser notifications on, a notification too. Does nothing when unset.
 */
export async function sendSignupAlerts(): Promise<number> {
  const to = Deno.env.get("ADMIN_ALERT_EMAIL")?.trim();
  if (!to) return 0;
  const db = adminClient();
  const { data, error } = await db.rpc("claim_signup_alerts", { max_rows: BATCH });
  if (error) throw new Error(error.message);
  const signups = (data ?? []) as Signup[];
  if (!signups.length) return 0;
  let more = 0;
  if (signups.length >= BATCH) {
    const { data: count } = await db.rpc("count_signups_after", { after_time: signups.at(-1)!.created_at });
    more = Number(count ?? 0);
  }
  const base = Deno.env.get("APP_URL")?.replace(/\/$/, "");
  await sendEmail(to, signupEmail(signups, more, base ? `${base}/app/` : undefined), emailConfigFromEnv());
  const { data: ownerId } = await db.rpc("user_id_for_email", { lookup_email: to });
  if (ownerId) {
    const total = signups.length + more;
    await sendPush(String(ownerId), {
      title: total === 1 ? "New sign-up" : `${total} new sign-ups`,
      body: total === 1
        ? `${signups[0].email ?? "Someone"} joined with ${providerName(signups[0].provider)}.`
        : signups.slice(0, 3).map((s) => s.email ?? "(no email)").join(", ") + (total > 3 ? "…" : ""),
      url: "/app/",
      tag: "signup",
    });
  }
  return signups.length;
}
