import { expect, type Page } from "@playwright/test";

/** Moves through the new-session steps with the action bar until step `n` is shown. */
export async function toStep(page: Page, n: number) {
  const form = page.locator("form[data-step]");
  if (await form.getAttribute("data-flow") === "steps") return await toPhoneStep(page, n);
  const current = Number(await form.getAttribute("data-step"));
  if (n === 5) {
    if (current !== 5) await page.getByRole("button", { name: "Review session", exact: true }).click();
    await expect(form).toHaveAttribute("data-step", "5");
    return;
  }
  if (current === 5) await page.locator(".step-bar").getByRole("button", { name: "Back", exact: true }).click();
  if (n === 1) await page.locator(".destination-options").evaluate((el: HTMLDetailsElement) => { el.open = true; });
  if (n === 3 || n === 4) await page.locator(".session-advanced").evaluate((el: HTMLDetailsElement) => { el.open = true; });
  if (n === 4) await showTiming(page);

}

/**
 * Phones show one part at a time: 1 text, 2 where & when, 3 style and fine-tune, 5 review.
 * `n` uses the desktop numbering (1 destination, 2 text, 3–4 settings, 5 review).
 */
async function toPhoneStep(page: Page, n: number) {
  const form = page.locator("form[data-step]");
  const target = n === 2 ? 1 : n === 1 ? 2 : n === 5 ? 5 : 3;
  const bar = page.locator(".step-bar");
  for (let i = 0; i < 6; i++) {
    const current = Number(await form.getAttribute("data-step"));
    if (current === target) break;
    if (current > target) await bar.getByRole("button", { name: "Back", exact: true }).click();
    else await bar.getByRole("button", { name: /^(Continue|Review session)$/ }).click();
    await expect(form).not.toHaveAttribute("data-step", String(current));
  }
  await expect(form).toHaveAttribute("data-step", String(target));
  if (n === 1) await page.locator(".destination-options").evaluate((el: HTMLDetailsElement) => { el.open = true; });
  if (n === 3 || n === 4) await page.locator(".session-advanced").evaluate((el: HTMLDetailsElement) => { el.open = true; });
  if (n === 4) await showTiming(page);
}

/** Fills a new session step by step and approves it, ready for Start. `atTiming` runs on the timing step. */
export async function fillNewSession(page: Page, { title, text, atTiming }: { title?: string; text: string; atTiming?: () => Promise<void> }) {
  await toStep(page, 2);
  await page.getByLabel("Text to enter").fill(text);
  await toStep(page, 1);
  if (title !== undefined) await page.getByLabel("Title").fill(title);
  // Existing session scenarios use an explicit sentence/one-hour fixture.
  if (!await page.locator("#duration option[value=\"60\"]").isDisabled()) await page.getByLabel("Finish within", { exact: true }).selectOption("60");
  await toStep(page, 4);
  await page.getByRole("radio", { name: /^Sentences/ }).check();
  if (atTiming) await atTiming();
  await showTiming(page);
  await expect(page.getByRole("status").filter({ hasText: /one insertion each|automated edits/ })).toBeVisible();
  await toStep(page, 5);
  await page.getByLabel(/I've read this exact text/).check();
}

/** Unfolds "See the full timing" on the new-session page, where the schedule and rhythm details live. */
export async function showTiming(page: Page) {
  await page.locator(".timing-details").evaluate((el: HTMLDetailsElement) => { el.open = true; });
}
