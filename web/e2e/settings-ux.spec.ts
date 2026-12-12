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

test("Appearance: text size and contrast apply at once and survive a reload", async ({ page }) => {
  await page.goto("/app/settings/#appearance");
  await page.getByRole("radio", { name: "Large", exact: true }).check();
  await expect(page.locator("html")).toHaveAttribute("data-text", "large");
  await page.getByRole("switch", { name: /Higher contrast/ }).check();
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "more");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-text", "large");
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "more");
});

test("Shortcuts: N opens New session, and can be turned off", async ({ page }) => {
  await page.goto("/app/");
  await expect(page.getByRole("link", { name: /New session/ }).first()).toBeVisible();
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("n");
  await page.waitForURL(/\/app\/new\/?$/);
  await page.goto("/app/settings/#shortcuts");
  await page.getByRole("switch", { name: /Single-key shortcuts/ }).uncheck();
  await page.goto("/app/");
  await expect(page.getByRole("link", { name: /New session/ }).first()).toBeVisible();
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("n");
  await page.waitForTimeout(400);
  expect(new URL(page.url()).pathname).toBe("/app/");
});

test("Preferences: email choices, keep days and time zone save to the account", async ({ page }) => {
  const saves: Record<string, unknown>[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH" && r.url().includes("/rest/v1/profiles")) saves.push(r.postDataJSON()); });
  await page.goto("/app/settings/#notifications");
  await page.getByRole("switch", { name: /weekly summary/ }).check();
  await expect.poll(() => saves.some((s) => s.email_weekly === true)).toBe(true);
  await page.goto("/app/settings/#data");
  await page.getByRole("radio", { name: "30 days" }).check();
  await expect.poll(() => saves.some((s) => s.keep_finished_days === 30)).toBe(true);
  await expect(page.getByRole("radio", { name: "30 days" })).toBeChecked();
  await page.goto("/app/settings/#profile");
  await page.getByLabel("Time zone").selectOption("Asia/Dhaka");
  await expect.poll(() => saves.some((s) => s.time_zone === "Asia/Dhaka")).toBe(true);
});

test("Session defaults: document, mistakes and writing hours are saved", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  page.on("request", (r) => { if (r.url().includes("/rpc/set_session_defaults")) sent = r.postDataJSON().defaults; });
  await page.goto("/app/settings/#defaults");
  await page.getByLabel("Document", { exact: true }).selectOption("ask");
  await page.getByLabel("Style", { exact: true }).selectOption("drafting");
  await page.getByLabel("Mistakes to fix while drafting").selectOption("more");
  await page.getByRole("checkbox", { name: /Only write between set hours/ }).check();
  await page.getByRole("button", { name: "Save defaults" }).click();
  await expect.poll(() => sent).toMatchObject({ target: "ask", mistakes: "more", work_window: { start: "09:00", end: "17:00" } });
});

test("Browser notifications: hidden until set up, then this device can subscribe and send a test", async ({ page }) => {
  await page.goto("/app/settings/#notifications");
  await expect(page.getByRole("switch", { name: /Email me when a session finishes/ })).toBeVisible();
  await expect(page.getByRole("switch", { name: /Browser notifications/ })).toHaveCount(0);

  const calls: string[] = [];
  await page.route("**/functions/v1/drips/push**", async (route) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(route.request().url()).pathname;
    calls.push(path);
    const body = path.endsWith("/push") ? { public_key: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM" }
      : path.endsWith("/test") ? { sent: 1 } : { subscribed: path.endsWith("/subscribe") };
    await route.fulfill({ json: body, headers: cors });
  });
  // Browser builds differ in push support, so stand in for the browser's push APIs.
  await page.addInitScript(() => {
    const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
    let current: unknown = null;
    const fake = { endpoint: "https://fcm.googleapis.com/fcm/send/e2e", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/e2e", keys }), unsubscribe: async () => { current = null; return true; } };
    const pushManager = { subscribe: async () => { current = fake; return fake; }, getSubscription: async () => current };
    const registration = { pushManager };
    Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
    Object.defineProperty(window, "Notification", { configurable: true, value: Object.assign(function Notification() {}, { permission: "default", requestPermission: async () => "granted" }) });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register: async () => registration, ready: Promise.resolve(registration), getRegistration: async () => (current ? registration : undefined) } });
  });
  await page.reload();
  const toggle = page.getByRole("switch", { name: /Browser notifications on this device/ });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked({ timeout: 15000 });
  expect(calls.some((c) => c.endsWith("/push/subscribe"))).toBe(true);
  await page.getByRole("button", { name: "Send a test" }).click();
  await expect(page.getByText(/Test sent/)).toBeVisible();
  await toggle.click();
  await expect(toggle).not.toBeChecked({ timeout: 15000 });
  expect(calls.some((c) => c.endsWith("/push/unsubscribe"))).toBe(true);
});
