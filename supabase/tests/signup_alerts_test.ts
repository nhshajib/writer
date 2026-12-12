import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.13";
import { providerName, signupEmail } from "../functions/_shared/signupAlerts.ts";

const at = "2026-12-12T05:30:00Z";

Deno.test("one sign-up names the person in the subject", () => {
  const mail = signupEmail([{ user_id: "1", email: "sam@example.com", provider: "google", created_at: at }], 0);
  assertEquals(mail.subject, "New sign-up: sam@example.com");
  assertStringIncludes(mail.text, "sam@example.com · Google · 2026-12-12 05:30 UTC");
});

Deno.test("a busy minute becomes one email with a count, escaped", () => {
  const mail = signupEmail(
    [
      { user_id: "1", email: "a@example.com", provider: "discord", created_at: at },
      { user_id: "2", email: "<b>@example.com", provider: "email", created_at: at },
    ],
    3,
    "https://typewit.com/app/",
  );
  assertEquals(mail.subject, "5 new sign-ups on TypeWit");
  assertStringIncludes(mail.text, "…and 3 more.");
  assertStringIncludes(mail.html, "&#60;b&#62;@example.com · email and password");
  assertStringIncludes(mail.html, 'href="https://typewit.com/app/"');
  assertEquals(providerName("apple"), "apple");
});
