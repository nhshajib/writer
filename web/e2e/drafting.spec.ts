import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { toStep } from "./helpers";

const SESSION = {
  access_token: "e2e-token", refresh_token: "e2e-refresh", token_type: "bearer", expires_in: 86400,
  expires_at: Math.floor(Date.now() / 1000) + 86400,
  user: { id: "u1", aud: "authenticated", role: "authenticated", email: "me@gmail.com", user_metadata: {}, app_metadata: { provider: "email", providers: ["email"] } },
};
const SOURCE = "The garden is ready for spring. We will plant the flowers near the fence. Keep these approved words unchanged.";

async function timingStep(page: Page) {
  await page.goto("/app/new/");
  await page.locator(".destination-options").evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.getByLabel("Title").fill("Drafting settings");
  await toStep(page, 2);
  await page.getByLabel("Text to enter").fill(SOURCE);
  await toStep(page, 4);
}
async function ready(page: Page) {
  await expect(page.getByRole("status").filter({ hasText: /one insertion each|automated edits/ })).toBeVisible();
}

test.beforeEach(async ({ page, request }) => {
  await request.post("/__test/reset");
  await page.addInitScript((session) => localStorage.setItem("sb-localhost-auth-token", JSON.stringify(session)), SESSION);
});

test("Pro picks Drafting with More mistakes and sends them with exact source approval", async ({ page, request }) => {
  await timingStep(page);
  await page.getByRole("button", { name: /^Drafting/ }).click();
  await expect(page.getByRole("radiogroup", { name: "Mistakes" })).toBeVisible();
  await page.getByRole("radio", { name: "More" }).check({ force: true });
  await ready(page);
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await toStep(page, 5);
  await expect(page.getByLabel(/I've read this exact text/)).not.toBeChecked();
  await expect(page.getByText(/I also approve the enabled simulated mistakes/)).toBeVisible();
  await page.getByLabel(/I've read this exact text/).check();
  await page.getByRole("button", { name: "Start session" }).click();
  await expect(page).toHaveURL(/\/app\/session/);
  const { requests } = await (await request.get("/__test/requests")).json();
  const created = requests.find((r: { method: string; path: string }) => r.method === "POST" && r.path === "/functions/v1/drips");
  expect(created.body.text).toBe(SOURCE);
  expect(created.body.rhythm).toBe("custom");
  expect(created.body.revision_sweep).toBe(true);
  expect(created.body.pacing.drafting).toEqual({ typo_rate_pct: 3, false_start_rate_pct: 2, sentence_pause_seconds: 2, sentence_pause_variation_pct: 25 });
  expect(created.body.approval.confirmed).toBe(true);
  expect(created.body.schedule_seed).toBeDefined();
});

test("old custom pace saved in the browser is ignored", async ({ page, request }) => {
  await page.addInitScript(() => {
    localStorage.setItem("typewit.pace", JSON.stringify({ wpm: 85, typoRate: 20, falseStartRate: 20, sentencePauseSeconds: 30, sentencePauseVariation: 50 }));
    localStorage.setItem("typewit.rhythm", "custom");
  });
  await timingStep(page);
  await expect(page.getByRole("button", { name: /^Natural/ })).toHaveAttribute("aria-pressed", "true");
  await ready(page);
  await toStep(page, 5);
  await page.getByLabel(/I've read this exact text/).check();
  await page.getByRole("button", { name: "Start session" }).click();
  await expect(page).toHaveURL(/\/app\/session/);
  const { requests } = await (await request.get("/__test/requests")).json();
  const created = requests.find((r: { method: string; path: string }) => r.method === "POST" && r.path === "/functions/v1/drips");
  expect(created.body.rhythm).toBe("natural");
  expect(created.body.pacing.drafting).toEqual({ typo_rate_pct: 0, false_start_rate_pct: 0, sentence_pause_seconds: 2, sentence_pause_variation_pct: 25 });
});

test("Free cannot pick Drafting", async ({ page, request }) => {
  await request.post("/__test/profile", { data: { plan: "free", subscription_status: null } });
  await timingStep(page);
  await expect(page.getByRole("button", { name: /^Drafting/ })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("radiogroup", { name: "Mistakes" })).toHaveCount(0);
  await ready(page);
  await toStep(page, 5);
  await expect(page.getByText(/I also approve the enabled simulated mistakes/)).toHaveCount(0);
});

test("changing the style, the finish time or the steps clears an earlier approval", async ({ page }) => {
  await timingStep(page);
  await ready(page);
  for (const change of [
    () => page.getByRole("button", { name: /^Drafting/ }).click(),
    () => page.getByLabel("Finish within", { exact: true }).selectOption("30"),
    () => page.getByRole("radio", { name: "Paragraphs" }).check({ force: true }),
  ]) {
    await toStep(page, 5);
    await page.getByLabel(/I've read this exact text/).check();
    await toStep(page, 4);
    await change();
    await ready(page);
    await toStep(page, 5);
    await expect(page.getByLabel(/I've read this exact text/)).not.toBeChecked();
  }
});

test("All at once is a finish-time choice and switching back requires renewed approval", async ({ page }) => {
  await timingStep(page);
  await page.getByLabel("Finish within", { exact: true }).selectOption("asap");
  await expect(page.getByRole("status").filter({ hasText: "whole text is entered in one insertion" })).toBeVisible();
  await toStep(page, 5);
  await page.getByRole("checkbox", { name: /I've read this exact text/ }).check();
  await toStep(page, 4);
  await page.getByLabel("Finish within", { exact: true }).selectOption("60");
  await ready(page);
  await toStep(page, 5);
  await expect(page.getByRole("checkbox", { name: /I've read this exact text/ })).not.toBeChecked();
});
