import { assert, assertEquals } from "jsr:@std/assert@1.0.13";
import webpush from "npm:web-push@3.6.7";
import { isGone, pushRequest, validateSubscription } from "../functions/_shared/push.ts";

const KEYS = {
  p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
  auth: "tBHItJI5svbpez7KI4CCXg",
};

Deno.test("only real browser push services are accepted", () => {
  assertEquals(validateSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: KEYS }), null);
  assertEquals(validateSubscription({ endpoint: "https://web.push.apple.com/QGs", keys: KEYS }), null);
  assertEquals(
    validateSubscription({ endpoint: "https://updates.push.services.mozilla.com/wpush/v2/x", keys: KEYS }),
    null,
  );
  assert(validateSubscription({ endpoint: "https://evil.example.com/push", keys: KEYS }));
  assert(validateSubscription({ endpoint: "https://fcm.googleapis.com.evil.com/x", keys: KEYS }));
  assert(validateSubscription({ endpoint: "http://fcm.googleapis.com/fcm/send/abc", keys: KEYS }));
  assert(
    validateSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "short", auth: KEYS.auth } }),
  );
  assert(
    validateSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: KEYS.p256dh, auth: "bad key!" } }),
  );
  assert(validateSubscription(null));
});

Deno.test("push requests are encrypted and signed for the device's endpoint", async () => {
  const vapid = { ...webpush.generateVAPIDKeys(), subject: "mailto:support@typewit.com" };
  const req = pushRequest(
    { id: "1", endpoint: "https://fcm.googleapis.com/fcm/send/abc", ...KEYS },
    { title: "Finished", body: "Your session finished.", url: "/app/" },
    vapid,
  );
  assertEquals(req.method, "POST");
  assertEquals(req.url, "https://fcm.googleapis.com/fcm/send/abc");
  assertEquals(req.headers.get("content-encoding"), "aes128gcm");
  assert(req.headers.get("authorization")?.startsWith("vapid t="));
  const body = new Uint8Array(await req.arrayBuffer());
  assert(body.length > 0);
  assert(!new TextDecoder().decode(body).includes("Finished"), "the message must not be sent in plain text");
});

Deno.test("404 and 410 mean the device is gone", () => {
  assert(isGone(404) && isGone(410));
  assert(!isGone(201) && !isGone(429) && !isGone(500));
});
