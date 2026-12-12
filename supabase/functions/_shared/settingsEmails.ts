import { adminClient } from "./env.ts";
import { emailConfigFromEnv, type EmailMessage, sendEmail } from "./notify.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 50;
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A plain transactional email: one paragraph per line, then a link to TypeWit. */
export function simpleEmail(
  subject: string,
  lines: string[],
  appUrl?: string,
  linkText = "Open TypeWit",
): EmailMessage {
  const text = [
    ...lines,
    ...(appUrl ? [`${linkText}: ${appUrl}`] : []),
    "Change which emails you get in Settings → Notifications.",
  ]
    .join("\n\n");
  const html = lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("") +
    (appUrl ? `<p><a href="${escapeHtml(appUrl)}">${escapeHtml(linkText)}</a></p>` : "") +
    `<p style="color:#666;font-size:13px">Change which emails you get in Settings → Notifications.</p>`;
  return { subject, text, html };
}

async function emailOf(userId: string): Promise<string | null> {
  const { data } = await adminClient().auth.admin.getUserById(userId);
  return data?.user?.email ?? null;
}

const appUrl = (path = "") => {
  const base = Deno.env.get("APP_URL");
  return base ? `${base.replace(/\/$/, "")}${path}` : undefined;
};

/** Sessions whose first part has just gone in: email owners who asked for it. Each session is handled once. */
export async function sendStartedEmails(now = Date.now()): Promise<number> {
  const db = adminClient();
  const { data: rows, error } = await db.from("drips")
    .select("id, user_id, document_title, word_count, deadline_at")
    .is("started_email_at", null).gt("chunks_written", 0)
    .gte("created_at", new Date(now - 8 * DAY_MS).toISOString())
    .order("created_at").limit(BATCH);
  if (error) throw new Error(error.message);
  if (!rows?.length) return 0;
  const owners = [...new Set(rows.map((r) => r.user_id))];
  const { data: profiles } = await db.from("profiles").select(
    "user_id, email_notifications, email_on_started, time_zone",
  )
    .in("user_id", owners);
  const byUser = new Map((profiles ?? []).map((p) => [p.user_id, p]));
  let sent = 0;
  for (const row of rows) {
    const { data: claimed } = await db.from("drips").update({ started_email_at: new Date(now).toISOString() })
      .eq("id", row.id).is("started_email_at", null).select("id");
    if (!claimed?.length) continue;
    const p = byUser.get(row.user_id);
    if (!p || p.email_notifications === false || !p.email_on_started) continue;
    const to = await emailOf(row.user_id);
    if (!to) continue;
    const name = row.document_title ? `"${row.document_title}"` : "your document";
    const finish = row.deadline_at ? ` It should finish around ${formatTime(row.deadline_at, p.time_zone)}.` : "";
    const result = await sendEmail(
      to,
      simpleEmail(
        "Your session has started",
        [`TypeWit has started adding your ${row.word_count} words to ${name}.${finish}`],
        appUrl(`/app/session/?id=${row.id}`),
        "Follow the session",
      ),
      emailConfigFromEnv(),
    );
    if (result === "sent") sent++;
  }
  return sent;
}

/** The deletion warning by email, for owners who want it. Called once per warned session. */
export async function sendExpiringEmail(row: { id: string; user_id: string }, notice: { title: string; body: string }) {
  const db = adminClient();
  const { data: p } = await db.from("profiles").select("email_notifications, email_on_expiring").eq(
    "user_id",
    row.user_id,
  )
    .maybeSingle();
  if (!p || p.email_notifications === false || p.email_on_expiring === false) return;
  const to = await emailOf(row.user_id);
  if (!to) return;
  await sendEmail(
    to,
    simpleEmail(notice.title, [notice.body], appUrl(`/app/session/?id=${row.id}`), "Open the session"),
    emailConfigFromEnv(),
  );
}

/** A short weekly summary for people who turned it on; nothing is sent for a quiet week. */
export async function sendWeeklySummaries(now = Date.now()): Promise<number> {
  const db = adminClient();
  const weekAgo = new Date(now - 7 * DAY_MS).toISOString();
  const { data: due, error } = await db.from("profiles").select("user_id, weekly_email_at")
    .eq("email_weekly", true).eq("email_notifications", true)
    .or(`weekly_email_at.is.null,weekly_email_at.lt.${weekAgo}`).limit(20);
  if (error) throw new Error(error.message);
  let sent = 0;
  for (const p of due ?? []) {
    const claim = db.from("profiles").update({ weekly_email_at: new Date(now).toISOString() }).eq("user_id", p.user_id);
    const { data: claimed } =
      await (p.weekly_email_at ? claim.eq("weekly_email_at", p.weekly_email_at) : claim.is("weekly_email_at", null))
        .select("user_id");
    if (!claimed?.length) continue;
    const { data: drips } = await db.from("drips").select(
      "status, word_count, chunks_written, total_chunks, completed_at",
    )
      .eq("user_id", p.user_id).gte("updated_at", weekAgo);
    const list = drips ?? [];
    if (!list.length) continue;
    const finished = list.filter((d) => d.status === "completed" && d.completed_at && d.completed_at >= weekAgo);
    const words = list.reduce(
      (sum, d) => sum + Math.round(d.word_count * Math.min(1, d.chunks_written / Math.max(1, d.total_chunks))),
      0,
    );
    const active = list.filter((d) => ["scheduled", "running", "paused"].includes(d.status)).length;
    const to = await emailOf(p.user_id);
    if (!to) continue;
    const lines = [
      `This week TypeWit entered about ${words.toLocaleString("en")} words for you, and ${finished.length} session${
        finished.length === 1 ? "" : "s"
      } finished.`,
      active ? `${active} session${active === 1 ? " is" : "s are"} still in progress.` : "No sessions are in progress.",
      "Finished sessions are deleted automatically after the time you chose in Settings → Your data.",
    ];
    if (
      (await sendEmail(
        to,
        simpleEmail("Your week on TypeWit", lines, appUrl("/app/"), "Open your dashboard"),
        emailConfigFromEnv(),
      )) === "sent"
    ) sent++;
  }
  return sent;
}

export function formatTime(iso: string, timeZone?: string | null): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  };
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone: timeZone || "UTC" }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(iso));
  }
}
