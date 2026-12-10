// Marketing email: consent-gated plan-ended emails, one-click unsubscribe links and the
// Resend contact list used for Broadcasts. Session notifications stay in notify.ts.
//
// The law this follows: US CAN-SPAM (an unsubscribe link and a postal address in every
// marketing email, honored promptly), UK/EU GDPR and PECR (opt-in first, consent recorded),
// and Gmail/Yahoo bulk-sender rules (RFC 8058 one-click List-Unsubscribe headers).
// Under-18s never receive marketing: the database refuses their opt-in.

import { sign, verify } from "./crypto.ts";
import { adminClient, requireEnv } from "./env.ts";
import { emailConfigFromEnv, type EmailMessage, sendEmail } from "./notify.ts";

export type MarketingKind = "day_pass_ended" | "pro_ended";

interface UnsubscribePayload {
  u: string;
  p: "unsubscribe";
}

function unsubscribeSecret(): string {
  // Derived from a secret every function already has, labelled so it can't be confused with other uses.
  return `marketing-unsubscribe:${requireEnv("SUPABASE_SERVICE_ROLE_KEY")}`;
}

/** A link token that unsubscribes one person, with no login. It does not expire. */
export function unsubscribeToken(userId: string, secret = unsubscribeSecret()): Promise<string> {
  return sign({ u: userId, p: "unsubscribe" } satisfies UnsubscribePayload, secret);
}

/** The user the token unsubscribes, or null if it was altered. */
export async function unsubscribeUser(token: string, secret = unsubscribeSecret()): Promise<string | null> {
  if (token.length > 512) return null;
  const payload = await verify<UnsubscribePayload>(token, secret);
  return payload?.p === "unsubscribe" && /^[0-9a-f-]{36}$/i.test(payload.u) ? payload.u : null;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const CONTENT: Record<MarketingKind, { subject: string; lines: string[]; cta: string }> = {
  day_pass_ended: {
    subject: "Your TypeWit Day Pass has ended",
    lines: [
      "Your Day Pass has ended, so your account is back on Free: 250 words a day and sessions up to 60 minutes.",
      "Need unlimited words again? Get another Day Pass for $3.99, or choose Pro for $6.99 a month or $60 a year. Eligible new subscribers get 3 days free.",
    ],
    cta: "See plans",
  },
  pro_ended: {
    subject: "Your TypeWit Pro plan has ended",
    lines: [
      "Your Pro plan has ended, so your account is back on Free: 250 words a day and sessions up to 60 minutes.",
      "You can come back to Pro any time for $6.99 a month or $60 a year, or get a $3.99 Day Pass for a single day.",
    ],
    cta: "See plans",
  },
};

/** A plan-ended email with its unsubscribe link, postal address and one-click headers. */
export function buildMarketingEmail(
  kind: MarketingKind,
  links: { app: string; unsubscribePage: string; oneClick: string },
  postalAddress: string,
): EmailMessage {
  const c = CONTENT[kind];
  const plans = `${links.app}/app/billing/`;
  const footer = [
    "You're getting this because you chose to receive offers from TypeWit.",
    `Unsubscribe: ${links.unsubscribePage}`,
    `TypeWit · ${postalAddress}`,
  ];
  const text = [...c.lines, `${c.cta}: ${plans}`, "", ...footer].join("\n\n");
  const html = c.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("") +
    `<p><a href="${escapeHtml(plans)}">${escapeHtml(c.cta)}</a></p>` +
    `<hr><p style="font-size:12px;color:#666">You're getting this because you chose to receive offers from TypeWit. ` +
    `<a href="${escapeHtml(links.unsubscribePage)}">Unsubscribe</a><br>TypeWit · ${escapeHtml(postalAddress)}</p>`;
  return {
    subject: c.subject,
    text,
    html,
    headers: {
      "List-Unsubscribe": `<${links.oneClick}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

/** Where a person unsubscribes: the page in the app, and the one-click endpoint mail apps call. */
export async function unsubscribeLinks(
  userId: string,
): Promise<{ app: string; unsubscribePage: string; oneClick: string }> {
  const app = requireEnv("APP_URL").replace(/\/$/, "");
  const token = encodeURIComponent(await unsubscribeToken(userId));
  const api = requireEnv("SUPABASE_URL").replace(/\/$/, "");
  return {
    app,
    unsubscribePage: `${app}/unsubscribe/?t=${token}`,
    oneClick: `${api}/functions/v1/marketing/unsubscribe?t=${token}`,
  };
}

/**
 * Sends queued plan-ended emails to opted-in adults. Without MARKETING_POSTAL_ADDRESS nothing is
 * sent: CAN-SPAM requires a postal address in every marketing email.
 */
export async function sendMarketingEmails(max = 20): Promise<void> {
  const postal = Deno.env.get("MARKETING_POSTAL_ADDRESS")?.trim();
  const base = emailConfigFromEnv();
  // Offers can come from their own address (for example news@mail.typewit.com), keeping session emails separate.
  const config = { ...base, from: Deno.env.get("MARKETING_EMAIL_FROM") || "TypeWit <noreply@typewit.com>" };
  if (!postal || !config.apiKey) return;
  const db = adminClient();
  const { data, error } = await db.rpc("claim_marketing_emails", { max_rows: max });
  if (error) {
    // The migration may not be applied yet.
    console.error("Marketing emails could not be claimed", error.message);
    return;
  }
  for (const row of (data ?? []) as { user_id: string; kind: MarketingKind; ref: string; email: string | null }[]) {
    if (!row.email) continue;
    const message = buildMarketingEmail(row.kind, await unsubscribeLinks(row.user_id), postal);
    const result = await sendEmail(row.email, message, config);
    const done = db.from("marketing_emails").update(
      result === "sent" ? { sent_at: new Date().toISOString() } : { claimed_at: null },
    ).eq("user_id", row.user_id).eq("kind", row.kind).eq("ref", row.ref);
    const { error: markError } = await done;
    if (markError) console.error("Marketing email state could not be saved", markError.message);
  }
}

/**
 * Mirrors consent changes into Resend's contact list, which Broadcasts send to. Only opted-in
 * adults are ever added; an opt-out marks the contact unsubscribed there too.
 */
export async function syncMarketingContacts(max = 50, fetchFn: typeof fetch = fetch): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey || Deno.env.get("RESEND_SYNC_CONTACTS") !== "true") return;
  const db = adminClient();
  const { data, error } = await db.from("profiles")
    .select("user_id, marketing_opt_in, marketing_updated_at, marketing_synced_at")
    .not("marketing_updated_at", "is", null)
    .order("marketing_updated_at", { ascending: true })
    .limit(max * 4);
  if (error) {
    console.error("Marketing contacts could not be read", error.message);
    return;
  }
  const due = (data ?? []).filter((p) =>
    !p.marketing_synced_at || Date.parse(p.marketing_updated_at) > Date.parse(p.marketing_synced_at)
  ).slice(0, max);
  const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
  for (const p of due) {
    const { data: user } = await db.auth.admin.getUserById(p.user_id);
    const email = user?.user?.email;
    let ok = !email; // No email: nothing to sync.
    if (email) {
      const unsubscribed = !p.marketing_opt_in;
      const contact = `https://api.resend.com/contacts/${encodeURIComponent(email)}`;
      let res = await fetchFn(contact, { method: "PATCH", headers, body: JSON.stringify({ unsubscribed }) });
      if (res.status === 404 && !unsubscribed) {
        await res.body?.cancel();
        res = await fetchFn("https://api.resend.com/contacts", {
          method: "POST",
          headers,
          body: JSON.stringify({ email, unsubscribed: false }),
        });
      }
      // An opt-out for someone who was never added needs nothing in Resend.
      ok = res.ok || (res.status === 404 && unsubscribed);
      if (!ok) console.error("Resend contact sync failed", res.status);
      await res.body?.cancel();
    }
    if (ok) {
      await db.from("profiles").update({ marketing_synced_at: p.marketing_updated_at }).eq("user_id", p.user_id)
        .eq("marketing_updated_at", p.marketing_updated_at);
    }
  }
}

/** Svix signature check, as Resend documents: HMAC-SHA256 of "id.timestamp.body" with the decoded secret. */
export async function verifySvix(headers: Headers, body: string, secret: string, nowMs = Date.now()): Promise<boolean> {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!id || !timestamp || !signatures || !secret.startsWith("whsec_")) return false;
  const t = Number(timestamp);
  if (!Number.isFinite(t) || Math.abs(nowMs / 1000 - t) > 300) return false;
  let keyBytes: Uint8Array<ArrayBuffer>;
  try {
    keyBytes = Uint8Array.from(atob(secret.slice(6)), (c) => c.charCodeAt(0));
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`)),
  );
  const expected = btoa(String.fromCharCode(...mac));
  return signatures.split(" ").some((part) => {
    const [version, value] = part.split(",", 2);
    if (version !== "v1" || !value || value.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < value.length; i++) diff |= value.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  });
}
