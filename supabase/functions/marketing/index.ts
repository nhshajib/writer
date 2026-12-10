// Marketing email endpoints. Deployed with verify_jwt = false: each request is authenticated
// by its own signature instead.
//
//   POST /marketing/unsubscribe?t=<token>   one-click (RFC 8058) from a mail app, or the
//                                           /unsubscribe page: { t } as JSON
//   POST /marketing/resend-webhook          Resend reporting a contact who unsubscribed from a
//                                           Broadcast (Svix-signed with RESEND_WEBHOOK_SECRET)

import { adminClient } from "../_shared/env.ts";
import { HttpError, json, readTextBounded, serve } from "../_shared/http.ts";
import { unsubscribeUser, verifySvix } from "../_shared/marketing.ts";

const MAX_BODY = 64 * 1024;

serve(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
  const url = new URL(req.url);
  const action = url.pathname.split("/").filter(Boolean).pop();
  const body = await readTextBounded(req, MAX_BODY);
  if (action === "unsubscribe") return await unsubscribe(url, req.headers.get("content-type") ?? "", body);
  if (action === "resend-webhook") return await resendWebhook(req.headers, body);
  throw new HttpError(404, "Not found.");
});

async function unsubscribe(url: URL, contentType: string, body: string): Promise<Response> {
  // A mail app's one-click request has the token in the URL and "List-Unsubscribe=One-Click" as the body.
  let token = url.searchParams.get("t");
  let source: "one_click" | "unsubscribe_link" = "one_click";
  if (!token && contentType.includes("application/json")) {
    try {
      token = (JSON.parse(body) as { t?: unknown }).t as string | null;
    } catch {
      throw new HttpError(400, "This unsubscribe link isn't valid.");
    }
    source = "unsubscribe_link";
  }
  const userId = typeof token === "string" ? await unsubscribeUser(token) : null;
  if (!userId) throw new HttpError(400, "This unsubscribe link isn't valid.");
  const { error } = await adminClient().rpc("apply_marketing_consent", {
    owner: userId,
    opt_in: false,
    change_source: source,
  });
  // A deleted account has nothing left to unsubscribe.
  if (error && !/No profile/.test(error.message)) throw new Error("The unsubscribe could not be saved.");
  return json({ unsubscribed: true });
}

async function resendWebhook(headers: Headers, body: string): Promise<Response> {
  const secret = Deno.env.get("RESEND_WEBHOOK_SECRET");
  if (!secret) throw new HttpError(503, "Not configured.");
  if (!await verifySvix(headers, body, secret)) throw new HttpError(400, "Invalid signature.");
  const event = JSON.parse(body) as { type?: string; data?: { email?: unknown; unsubscribed?: unknown } };
  const email = typeof event.data?.email === "string" ? event.data.email : null;
  const optedOut = event.type === "contact.deleted" ||
    (event.type === "contact.updated" && event.data?.unsubscribed === true);
  if (!email || !optedOut) return json({ received: true });
  const db = adminClient();
  const { data: userId, error } = await db.rpc("marketing_user_by_email", { address: email });
  if (error) throw new Error("The unsubscribe could not be checked.");
  if (!userId) return json({ received: true });
  const { error: saveError } = await db.rpc("apply_marketing_consent", {
    owner: userId,
    opt_in: false,
    change_source: "provider",
  });
  if (saveError && !/No profile/.test(saveError.message)) throw new Error("The unsubscribe could not be saved.");
  // Already unsubscribed in Resend: mark it synced so the contact sync doesn't repeat it.
  await db.from("profiles").update({ marketing_synced_at: new Date().toISOString() }).eq("user_id", userId);
  return json({ received: true });
}
