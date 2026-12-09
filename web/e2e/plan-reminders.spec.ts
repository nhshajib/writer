import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const SESSION = { access_token: "e2e-token", refresh_token: "e2e-refresh", token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now()/1000)+86400, user: { id: "u1", aud: "authenticated", role: "authenticated", email: "fixture@example.invalid", user_metadata: {}, app_metadata: { provider: "email", providers: ["email"] } } };
test.beforeEach(async ({page,request}) => {
  await request.post("/__test/reset");
  await page.addInitScript(s=>localStorage.setItem("sb-localhost-auth-token",JSON.stringify(s)),SESSION);
});

test("a Day Pass ending within 2 hours shows a one-time reminder with Pro offers", async ({page,request}) => {
  await request.post("/__test/profile",{data:{plan:"free",subscription_status:null,day_pass_expires_at:new Date(Date.now()+3600000).toISOString()}});
  await page.goto("/app/");
  const sheet = page.getByRole("dialog",{name:"Your Day Pass ends soon"});
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button",{name:/Pro yearly/})).toBeVisible();
  await expect(sheet.getByRole("button",{name:/Pro monthly/})).toBeVisible();
  await expect(sheet.getByText(/3 days free/)).toBeVisible();
  await sheet.getByRole("button",{name:"Close"}).click();
  await expect(sheet).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading",{level:1})).toBeVisible();
  await expect(page.getByRole("dialog",{name:"Your Day Pass ends soon"})).toHaveCount(0);
});

test("after a Day Pass ends the dashboard offers Day Pass, Pro monthly and yearly, and the notice can be hidden", async ({page,request}) => {
  const checkouts:string[]=[];
  await page.route("**/functions/v1/billing/checkout",async route=>{
    checkouts.push(route.request().postDataJSON().interval);
    await route.fulfill({status:400,contentType:"application/json",body:JSON.stringify({error:"Checkout test response"})});
  });
  await request.post("/__test/profile",{data:{plan:"free",subscription_status:null,day_pass_expires_at:new Date(Date.now()-3600000).toISOString()}});
  for (const width of [390,1280]) {
    await page.setViewportSize({width,height:844});
    await page.goto("/app/");
    await expect(page.getByRole("heading",{name:"Your Day Pass has ended"})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  const notice = page.getByRole("region",{name:"Your Day Pass has ended"});
  await notice.getByRole("button",{name:/Pro monthly/}).click();
  await expect(notice.getByRole("alert")).toContainText("Checkout test response");
  await notice.getByRole("button",{name:/Day Pass/}).click();
  await expect.poll(()=>checkouts).toEqual(["month","day"]);
  const result = await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa"]).analyze();
  expect(result.violations.map(v=>v.id)).toEqual([]);
  await notice.getByRole("button",{name:"Hide this notice"}).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading",{level:1})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Your Day Pass has ended"})).toHaveCount(0);
});

test("a canceled Pro plan shows the ended notice", async ({page,request}) => {
  await request.post("/__test/profile",{data:{plan:"free",subscription_status:"canceled",day_pass_expires_at:null}});
  await page.goto("/app/");
  await expect(page.getByRole("heading",{name:"Your Pro plan has ended"})).toBeVisible();
});
