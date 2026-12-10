import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.13";
import { buildMarketingEmail, unsubscribeToken, unsubscribeUser, verifySvix } from "../functions/_shared/marketing.ts";

const USER = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const SECRET = "test-secret";

Deno.test("unsubscribe tokens name one user and reject tampering or another secret", async () => {
  const token = await unsubscribeToken(USER, SECRET);
  assertEquals(await unsubscribeUser(token, SECRET), USER);
  assertEquals(await unsubscribeUser(token, "other-secret"), null);
  const [body, sig] = token.split(".");
  assertEquals(await unsubscribeUser(`${body}x.${sig}`, SECRET), null);
  assertEquals(await unsubscribeUser("not-a-token", SECRET), null);
  assertEquals(await unsubscribeUser("a".repeat(600), SECRET), null);
});

Deno.test("plan-ended emails carry the unsubscribe link, postal address and one-click headers", () => {
  const links = {
    app: "https://typewit.com",
    unsubscribePage: "https://typewit.com/unsubscribe/?t=abc",
    oneClick: "https://api.example/functions/v1/marketing/unsubscribe?t=abc",
  };
  for (const kind of ["day_pass_ended", "pro_ended"] as const) {
    const email = buildMarketingEmail(kind, links, "1 Main St, Springfield <USA>");
    assertStringIncludes(email.text, links.unsubscribePage);
    assertStringIncludes(email.text, "1 Main St, Springfield <USA>");
    assertStringIncludes(email.html, 'href="https://typewit.com/unsubscribe/?t=abc"');
    // Escaped in HTML.
    assertStringIncludes(email.html, "Springfield &#60;USA&#62;");
    assertEquals(email.headers?.["List-Unsubscribe"], `<${links.oneClick}>`);
    assertEquals(email.headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    assert(email.subject.length > 0);
  }
});

async function svixHeaders(secret: string, id: string, timestamp: number, body: string): Promise<Headers> {
  const key = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(secret.slice(6)), (c) => c.charCodeAt(0)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`)),
  );
  return new Headers({
    "svix-id": id,
    "svix-timestamp": String(timestamp),
    "svix-signature": `v1,${btoa(String.fromCharCode(...mac))}`,
  });
}

Deno.test("Resend webhooks are accepted only with a fresh, matching Svix signature", async () => {
  const secret = `whsec_${btoa("resend-test-key")}`;
  const now = 1_800_000_000_000;
  const body = JSON.stringify({ type: "contact.updated", data: { email: "a@example.com", unsubscribed: true } });
  const headers = await svixHeaders(secret, "msg_1", now / 1000, body);
  assert(await verifySvix(headers, body, secret, now));
  assertEquals(await verifySvix(headers, body + " ", secret, now), false);
  assertEquals(await verifySvix(headers, body, `whsec_${btoa("other")}`, now), false);
  assertEquals(await verifySvix(headers, body, secret, now + 10 * 60_000), false);
  assertEquals(await verifySvix(new Headers(), body, secret, now), false);
});
