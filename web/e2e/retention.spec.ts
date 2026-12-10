import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { fillNewSession } from "./helpers";

/* Finished sessions are deleted 15 days after they finish; three days before, Home and the session warn, and Keep adds 30 days once. */

const SESSION = {
  access_token: "e2e-token",
  refresh_token: "e2e-refresh",
  token_type: "bearer",
  expires_in: 3600 * 24,
  expires_at: Math.floor(Date.now() / 1000) + 3600 * 24,
  user: { id: "u1", aud: "authenticated", role: "authenticated", email: "me@gmail.com", user_metadata: { name: "Sam" }, app_metadata: {} },
};
const TEXT = "First line of the report. Second line follows. Third line ends it.";

async function finishedSession(page: Page, request: import("@playwright/test").APIRequestContext, title: string) {
  await page.goto("/app/new/");
  await fillNewSession(page, { title, text: TEXT });
  await page.getByRole("button", { name: "Start session" }).click();
  await page.waitForURL(/\/app\/session\/?\?id=/);
  const id = new URL(page.url()).searchParams.get("id")!;
  await request.post("/__test/advance", { data: { id, written: 99 } });
  return id;
}

test.beforeEach(async ({ page, request }) => {
  await request.post("/__test/reset");
  await page.addInitScript((session) => localStorage.setItem("sb-localhost-auth-token", JSON.stringify(session)), SESSION);
});

test("a finished session shows when it will be deleted, and can be kept once", async ({ page, request }) => {
  const id = await finishedSession(page, request, "Lab report");
  await page.goto(`/app/session/?id=${id}`);
  await expect(page.locator(".retention-notice")).toContainText("Saved until");
  await expect(page.locator(".retention-notice")).toContainText("you can keep this one for 30 more days");

  // Three days or fewer: Home warns, with Open to copy and Keep.
  await request.post("/__test/expire", { data: { id, days: 2 } });
  await page.goto("/app/");
  const card = page.getByRole("region", { name: "Deleting soon" });
  await expect(card).toContainText("Lab report");
  await expect(card).toContainText("Deleted in 2 days");
  const axe = await new AxeBuilder({ page }).include(".retention-card").withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  await card.getByRole("button", { name: "Keep 30 more days" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Kept until/ })).toBeVisible();
  await expect(card).toHaveCount(0);

  // Kept once: no second Keep; the session says so.
  await page.goto(`/app/session/?id=${id}`);
  await expect(page.locator(".retention-notice")).toContainText("already been kept once");
  await expect(page.getByRole("button", { name: "Keep 30 more days" })).toHaveCount(0);
});

test("the warning on a session offers Copy text and Keep", async ({ page, request, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await finishedSession(page, request, "History essay");
  await request.post("/__test/expire", { data: { id, days: 1 } });
  await page.goto(`/app/session/?id=${id}`);
  const notice = page.getByRole("alert").filter({ hasText: "This session will be deleted tomorrow." });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Copy text" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(TEXT);
  await notice.getByRole("button", { name: "Keep 30 more days" }).click();
  await expect(page.locator(".retention-notice")).toContainText("already been kept once");
});

test("an active session has no deletion date", async ({ page }) => {
  await page.goto("/app/new/");
  await fillNewSession(page, { title: "Ongoing", text: TEXT });
  await page.getByRole("button", { name: "Start session" }).click();
  await page.waitForURL(/\/app\/session\/?\?id=/);
  await expect(page.locator(".retention-notice")).toHaveCount(0);
});
