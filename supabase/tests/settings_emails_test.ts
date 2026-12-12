import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.13";
import { formatTime, simpleEmail } from "../functions/_shared/settingsEmails.ts";

Deno.test("simple emails escape text, link to the app and say where to change emails", () => {
  const mail = simpleEmail(
    "Started",
    ['Adding words to "<Lab & report>"'],
    "https://typewit.com/app/?a=1&b=2",
    "Follow",
  );
  assertEquals(mail.subject, "Started");
  assertStringIncludes(mail.html!, "&#60;Lab &#38; report&#62;");
  assertStringIncludes(mail.html!, 'href="https://typewit.com/app/?a=1&#38;b=2"');
  assertStringIncludes(mail.text, "Follow: https://typewit.com/app/?a=1&b=2");
  assertStringIncludes(mail.text, "Settings → Notifications");
});

Deno.test("times are shown in the account's time zone, falling back to UTC", () => {
  const iso = "2026-12-12T15:30:00Z";
  assertStringIncludes(formatTime(iso, "Asia/Dhaka"), "9:30");
  assertStringIncludes(formatTime(iso, null), "3:30");
  assertStringIncludes(formatTime(iso, "Not/AZone"), "UTC");
});
