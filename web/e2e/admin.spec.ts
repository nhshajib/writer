import { ADMIN_PATH } from "../lib/admin";
import { expect, test } from "@playwright/test";

const SESSION = {
  access_token: "e2e-token",
  refresh_token: "e2e-refresh",
  token_type: "bearer",
  expires_in: 3600 * 24,
  expires_at: Math.floor(Date.now() / 1000) + 3600 * 24,
  user: { id: "u1", aud: "authenticated", role: "authenticated", email: "me@gmail.com", user_metadata: { name: "Sam" }, app_metadata: {} },
};

test.beforeEach(async ({ page, request }) => {
  await request.post("/__test/reset");
  await page.addInitScript((session) => { localStorage.setItem("sb-localhost-auth-token", JSON.stringify(session)); }, SESSION);
});

test("non-admins see a missing page, and nothing links to admin", async ({ page }) => {
  await page.goto("/app/");
  await expect(page.locator('a[href*="/app/lantern-89e4ae86"]')).toHaveCount(0);
  await page.goto(ADMIN_PATH);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByText("Revenue")).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("admins see the overview, filter users, open one and see sessions", async ({ page, request }) => {
  await request.post("/__test/admin", { data: { admin: true } });
  await page.goto(ADMIN_PATH);
  await expect(page.getByRole("heading", { name: "Admin", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "From sign-up to paid" })).toBeVisible();
  await expect(page.getByText("0 monthly · 1 yearly")).toBeVisible();
  await expect(page.locator(".admin-stat", { hasText: "Scheduler" })).toContainText("Running");

  await page.getByRole("tab", { name: "Users" }).click();
  await expect(page).toHaveURL(/tab=users/);
  await expect(page.getByRole("button", { name: "payer@example.com" })).toBeVisible();
  await expect(page.getByText("Pro yearly")).toBeVisible();
  await page.getByLabel("Plan").selectOption("paying");
  await expect(page.getByRole("button", { name: "newbie@example.com" })).toHaveCount(0);
  await expect(page.getByText("1 account", { exact: true })).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^typewit-users-\d{4}-\d{2}-\d{2}\.csv$/);

  await page.getByRole("button", { name: "payer@example.com" }).click();
  await expect(page).toHaveURL(/user=11111111/);
  await expect(page.getByRole("heading", { name: "payer@example.com" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Open customer/ })).toHaveAttribute("href", /dashboard\.stripe\.com\/customers\/cus_test123/);
  await expect(page.getByRole("cell", { name: /Essay draft/ })).toBeVisible();
  await page.getByRole("button", { name: /All users/ }).click();

  await page.goto(ADMIN_PATH + "?tab=sessions");
  await expect(page.getByRole("cell", { name: /Essay draft/ })).toBeVisible();
  await expect(page.getByText("Typing", { exact: true })).toBeVisible();
});

test("admin works on a phone without sideways page scrolling", async ({ page, request }) => {
  await request.post("/__test/admin", { data: { admin: true } });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(ADMIN_PATH);
  await expect(page.getByRole("heading", { name: "From sign-up to paid" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
