import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const SESSION = { access_token: "e2e-token", refresh_token: "e2e-refresh", token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now()/1000)+86400, user: { id: "u1", aud: "authenticated", role: "authenticated", email: "fixture@example.invalid", user_metadata: {}, app_metadata: { provider: "email", providers: ["email"] } } };
test.beforeEach(async ({request}) => { await request.post("/__test/reset"); });

test("Join offers an optional, unticked opt-in for tips and offers", async ({page}) => {
  await page.goto("/signup/");
  const offers = page.getByRole("checkbox",{name:/tips and offers/});
  await expect(offers).not.toBeChecked();
  await expect(page.getByText(/for adults only; unsubscribe any time/)).toBeVisible();
});

test("an adult can turn offers on and off in Settings; a minor can't", async ({page,request}) => {
  await page.addInitScript(s=>localStorage.setItem("sb-localhost-auth-token",JSON.stringify(s)),SESSION);
  await page.goto("/app/settings/#notifications");
  const toggle = page.getByRole("switch",{name:/tips and offers/});
  await expect(toggle).not.toBeChecked();
  // Saved first, then shown: click and wait for the confirmed state.
  await toggle.click();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  const calls = (await (await request.get("/__test/requests")).json()).requests
    .filter((r:{path:string})=>r.path==="/rest/v1/rpc/set_marketing_consent").map((r:{body:{opt_in:boolean;change_source:string}})=>[r.body.opt_in,r.body.change_source]);
  expect(calls).toEqual([[true,"settings"],[false,"settings"]]);

  await request.post("/__test/profile",{data:{birth_year:new Date().getUTCFullYear()-15}});
  await page.reload();
  await expect(page.getByText("Offers by email are only for adults (18 or over).")).toBeVisible();
  await expect(page.getByRole("switch",{name:/tips and offers/})).toHaveCount(0);
});

test("a ticked Join box is recorded once the account's adult age is confirmed", async ({page,request}) => {
  await page.addInitScript(s=>{ localStorage.setItem("sb-localhost-auth-token",JSON.stringify(s)); localStorage.setItem("typewit.pendingMarketing","1"); },SESSION);
  await page.goto("/app/");
  await expect.poll(async()=>(await (await request.get("/__test/requests")).json()).requests
    .filter((r:{path:string})=>r.path==="/rest/v1/rpc/set_marketing_consent").map((r:{body:{change_source:string}})=>r.body.change_source)).toEqual(["signup"]);
  expect(await page.evaluate(()=>localStorage.getItem("typewit.pendingMarketing"))).toBeNull();
});

test("the unsubscribe link works without signing in, and a broken link says so", async ({page}) => {
  await page.goto("/unsubscribe/?t=valid-token");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content",/noindex/);
  await page.getByRole("button",{name:"Unsubscribe"}).click();
  await expect(page.getByRole("heading",{name:"You're unsubscribed"})).toBeVisible();
  const result = await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa"]).analyze();
  expect(result.violations.map(v=>v.id)).toEqual([]);
  await page.goto("/unsubscribe/?t=tampered");
  await page.getByRole("button",{name:"Unsubscribe"}).click();
  await expect(page.locator(".unsubscribe .alert-error")).toContainText("isn't complete");
});
