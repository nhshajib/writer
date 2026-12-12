import webpush from "npm:web-push@3.6.7";
import { adminClient } from "./env.ts";

export interface PushMessage {
  title: string;
  body: string;
  /** Path inside the app to open when the notification is clicked. */
  url: string;
  /** Notifications with the same tag replace each other. */
  tag?: string;
}

export interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Null when browser notifications aren't set up on this server. */
export function vapidFromEnv(): VapidConfig | null {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: Deno.env.get("VAPID_SUBJECT") || "mailto:support@typewit.com" };
}

/** Builds the encrypted Web Push request for one device. */
export function pushRequest(sub: PushSubscriptionRow, message: PushMessage, vapid: VapidConfig): Request {
  const details = webpush.generateRequestDetails(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify(message),
    { vapidDetails: vapid, TTL: 6 * 60 * 60, urgency: "normal" },
  );
  return new Request(details.endpoint, {
    method: details.method,
    headers: details.headers as Record<string, string>,
    body: new Uint8Array(details.body as Uint8Array),
  });
}

/** Push services answer 404 or 410 once a device has unsubscribed or expired. */
export const isGone = (status: number) => status === 404 || status === 410;

/**
 * Sends `message` to each of the user's devices. Devices the push service reports gone are removed.
 * Never throws: a notification problem must not affect a session.
 */
export async function sendPush(
  userId: string,
  message: PushMessage,
  options: { vapid?: VapidConfig | null; fetcher?: typeof fetch } = {},
): Promise<number> {
  const vapid = options.vapid === undefined ? vapidFromEnv() : options.vapid;
  if (!vapid) return 0;
  const fetcher = options.fetcher ?? fetch;
  try {
    const db = adminClient();
    const { data: subs } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth")
      .eq("user_id", userId).limit(10);
    let sent = 0;
    for (const sub of subs ?? []) {
      try {
        const res = await fetcher(pushRequest(sub, message, vapid), { signal: AbortSignal.timeout(8000) });
        await res.body?.cancel();
        if (isGone(res.status)) await db.from("push_subscriptions").delete().eq("id", sub.id);
        else if (res.ok) {
          sent++;
          await db.from("push_subscriptions").update({ last_sent_at: new Date().toISOString() }).eq("id", sub.id);
        }
      } catch (error) {
        console.error("Push to one device failed", sub.id, error);
      }
    }
    return sent;
  } catch (error) {
    console.error("Push failed", userId, error);
    return 0;
  }
}

/** Checks a subscription sent by a browser before it is stored. Returns an error message, or null. */
export function validateSubscription(body: unknown): string | null {
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (!b || typeof b.endpoint !== "string" || typeof b.keys !== "object" || !b.keys) {
    return "That isn't a browser subscription.";
  }
  let url: URL;
  try {
    url = new URL(b.endpoint);
  } catch {
    return "That isn't a browser subscription.";
  }
  if (url.protocol !== "https:" || b.endpoint.length > 2048) return "That isn't a browser subscription.";
  // Only the browsers' own push services, so TypeWit never sends requests to arbitrary hosts.
  if (!PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))) {
    return "This browser's push service isn't supported.";
  }
  const key = /^[A-Za-z0-9_-]+=*$/;
  if (
    typeof b.keys.p256dh !== "string" || !key.test(b.keys.p256dh) || b.keys.p256dh.length < 20 ||
    b.keys.p256dh.length > 200
  ) {
    return "That isn't a browser subscription.";
  }
  if (typeof b.keys.auth !== "string" || !key.test(b.keys.auth) || b.keys.auth.length < 8 || b.keys.auth.length > 100) {
    return "That isn't a browser subscription.";
  }
  return null;
}

/** Push services used by Chrome, Edge, Firefox and Safari. */
export const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "push.apple.com",
];
