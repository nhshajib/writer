import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.13";
import { expiryNotice, SESSION_RETENTION } from "../functions/_shared/retention.ts";

const DAY = 24 * 60 * 60 * 1000;

Deno.test("retention keeps 15 days, warns 3 days before, and Keep adds 30 days once", () => {
  assertEquals(SESSION_RETENTION, { keepDays: 15, warnDaysBefore: 3, extendDays: 30 });
});

Deno.test("the expiry notice names the session and counts whole days left", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  const three = expiryNotice("Lab report", new Date(now + 3 * DAY).toISOString(), now);
  assertStringIncludes(three.body, '"Lab report" and its saved text will be deleted in 3 days.');
  assertStringIncludes(three.body, "keep it for 30 more days");
  const soon = expiryNotice(null, new Date(now + 2 * 60 * 60 * 1000).toISOString(), now);
  assertStringIncludes(soon.body, "A finished session and its saved text will be deleted in 1 day.");
});
