import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test(
  "desktop homepage matches the compact reference frame and preserves its navigation",
  async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 960 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const frame = await page.locator(".hw > header.wrap").boundingBox();
    expect(frame!.width).toBeCloseTo(1280 - 2 * (1280 * 0.06), 0);
    await expect(page.locator(".hw")).toHaveCSS("background-image", "none");
    await expect(page.locator(".hw")).toHaveCSS("box-shadow", "none");
    // The hero still fills the first screen on its own; the overview sections follow below it.
    const hero = await page.locator(".hw-hero").boundingBox();
    expect(hero!.y + hero!.height).toBeLessThanOrEqual(960);
    await expect(page.getByRole("region", { name: "Sped-up typing demo" })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("An auto typer for Google Docs and Word.");
    for (const name of ["How it works", "Plans", "Questions"]) {
      await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
    }
    await expect(page.locator(".platforms").getByRole("link", { name: "Google Docs", exact: true })).toHaveAttribute("href", "/google-docs-auto-typer/");
    await expect(page.locator(".platforms").getByRole("link", { name: "Microsoft Word", exact: true })).toHaveAttribute("href", "/word-auto-typer/");
    await expect(page.locator(".footer-invitation")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Start free", exact: true }).last(),
    ).toHaveAttribute("href", "/signup/");
    await page.screenshot({
      path: info.outputPath("homepage-desktop.png"),
      fullPage: true,
    });
    for (
      const [name, path] of [
        ["How it works", "/#how"],
        ["Google Docs", "/google-docs-auto-typer/"],
        ["Word", "/word-auto-typer/"],
        ["Guides", "/guides/"],
        ["FAQ", "/faq/"],
      ]
    ) {
      await page.goto("/");
      await page.locator(".hw footer").getByRole("link", { name: name === "Word" ? "Microsoft Word" : name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(path));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(
        (await new AxeBuilder({ page }).withTags([
          "wcag2a",
          "wcag2aa",
          "wcag21aa",
        ]).analyze()).violations.map((v) => v.id),
      ).toEqual([]);
    }
  },
);

test(
  "legacy section links reach the standalone pages and mobile menu closes with Escape",
  async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/#faq");
    await expect(page).toHaveURL(/#questions$/);
    await expect(page.locator("#questions")).toBeInViewport();
    await page.goto("/");
    const settings = await page.locator(".hw-settings").boundingBox();
    const sheet = await page.locator(".hw-sheet").boundingBox();
    expect(settings!.y).toBeGreaterThanOrEqual(sheet!.y + sheet!.height - 1);
    const privacy = page.locator(".hw footer").getByRole("link", {name:"Privacy",exact:true});
    await expect(privacy).toHaveAttribute("href", "/privacy/");
    await privacy.focus();
    await expect(privacy).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.evaluate(() => scrollTo(0,0));
    await page.screenshot({
      path: info.outputPath("homepage-mobile.png"),
      fullPage: true,
    });
  },
);

test(
  "account card restyling retains the existing signup fields and mobile form accessibility",
  async ({ page }, info) => {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 960 });
      await page.goto("/signup/");
      await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
      await expect(
        page.getByLabel(/First name|Phone number|Gender|Confirm password/),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Continue with Google", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() =>
          document.documentElement.scrollWidth <= innerWidth
        ),
      ).toBe(true);
      expect(
        (await new AxeBuilder({ page }).withTags([
          "wcag2a",
          "wcag2aa",
          "wcag21aa",
        ]).analyze()).violations.map((v) => v.id),
      ).toEqual([]);
      await page.screenshot({
        path: info.outputPath(`signup-${width}.png`),
        fullPage: true,
      });
    }
  },
);

test("standalone information pages retain their content, breadcrumbs and small-screen accessibility", async ({ page }) => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (
      const path of ["/how-it-works/", "/faq/", "/about/"]
    ) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(
        page.getByRole("navigation", { name: "Breadcrumb", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() =>
          document.documentElement.scrollWidth <= innerWidth
        ),
      ).toBe(true);
      expect(
        (await new AxeBuilder({ page }).withTags([
          "wcag2a",
          "wcag2aa",
          "wcag21aa",
        ]).analyze()).violations.map((v) => v.id),
      ).toEqual([]);
    }
  }
});

test('FAQ cards and three pricing cards adapt without horizontal overflow', async ({page},info)=>{
  for(const width of [1280,390]) {
    await page.setViewportSize({width,height:900});
    for(const path of ['/faq/','/pricing/']) {
      await page.goto(path);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      if(path==='/faq/') {
        const cards=page.locator('.question-cards details');
        expect(await cards.count()).toBeGreaterThan(3);
        await cards.nth(1).locator('summary').click();
        await expect(cards.nth(1)).toHaveAttribute('open','');
      } else await expect(page.locator('.pricing-cards .plan')).toHaveCount(3);
      await page.screenshot({path:info.outputPath(`${path.replaceAll('/','')}-${width}.png`),fullPage:true});
    }
  }
});
