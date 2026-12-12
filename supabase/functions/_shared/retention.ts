import { adminClient } from "./env.ts";
import { sendExpiringEmail } from "./settingsEmails.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a finished session is kept by default (each person can choose 7, 15 or 30 days in Settings),
 * when the warning goes out, and how long "Keep" adds (once). */
export const SESSION_RETENTION = { keepDays: 15, warnDaysBefore: 3, extendDays: 30 } as const;

const FINISHED = ["completed", "canceled", "failed"];
const BATCH = 500;

/** The dashboard notice for a session that will be deleted soon. */
export function expiryNotice(title: string | null, deleteAfter: string, now: number) {
  const days = Math.max(1, Math.ceil((Date.parse(deleteAfter) - now) / DAY_MS));
  const name = title ? `"${title}"` : "A finished session";
  return {
    title: "A saved session will be deleted soon",
    body: `${name} and its saved text will be deleted in ${days} day${days === 1 ? "" : "s"}. ` +
      `Open it to copy the text, or keep it for ${SESSION_RETENTION.extendDays} more days.`,
  };
}

/**
 * Warns owners three days before a finished session is deleted, then deletes sessions whose date
 * has passed (their log and notifications go with them). Safe to run often: each warning is sent
 * once per deletion date, and both steps work in bounded batches.
 */
export async function expireFinishedSessions(now = Date.now()): Promise<{ warned: number; deleted: number }> {
  const db = adminClient();
  const nowIso = new Date(now).toISOString();
  let warned = 0, deleted = 0;

  const { data: due, error: dueError } = await db.from("drips")
    .select("id, user_id, document_title, delete_after")
    .in("status", FINISHED).is("delete_warned_at", null).gt("delete_after", nowIso)
    .lte("delete_after", new Date(now + SESSION_RETENTION.warnDaysBefore * DAY_MS).toISOString())
    .order("delete_after").limit(BATCH);
  if (dueError) throw new Error(dueError.message);
  for (const row of due ?? []) {
    const notice = expiryNotice(row.document_title, row.delete_after, now);
    const { error } = await db.from("notifications").upsert(
      { user_id: row.user_id, drip_id: row.id, kind: "drip_expiring", ...notice },
      { onConflict: "drip_id,kind", ignoreDuplicates: true },
    );
    if (error) {
      console.error("Expiry warning failed", row.id, error.message);
      continue;
    }
    const { data: marked } = await db.from("drips").update({ delete_warned_at: nowIso }).eq("id", row.id)
      .eq("delete_after", row.delete_after).is("delete_warned_at", null).select("id");
    if (marked?.length) {
      await sendExpiringEmail(row, notice).catch((e) => console.error("Expiry email failed", row.id, e));
    }
    warned++;
  }

  const { data: expired, error: expiredError } = await db.from("drips").select("id")
    .in("status", FINISHED).lte("delete_after", nowIso).limit(BATCH);
  if (expiredError) throw new Error(expiredError.message);
  const ids = (expired ?? []).map((r) => r.id);
  if (ids.length) {
    // Re-check the date in the delete itself, in case the owner pressed Keep a moment ago.
    const { data: gone, error } = await db.from("drips").delete().in("id", ids).in("status", FINISHED)
      .lte("delete_after", nowIso).select("id");
    if (error) throw new Error(error.message);
    deleted = gone?.length ?? 0;
  }
  return { warned, deleted };
}
