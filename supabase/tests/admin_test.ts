import { assertEquals } from "jsr:@std/assert@1.0.13";
import { adminRouteParts, userListParams } from "../functions/_shared/admin.ts";
import { subscriptionTerms } from "../functions/_shared/stripe.ts";

Deno.test("admin routes are read after the function name", () => {
  assertEquals(adminRouteParts("https://x.supabase.co/functions/v1/admin/users/abc"), ["users", "abc"]);
  assertEquals(adminRouteParts("https://x.supabase.co/functions/v1/admin"), []);
});

Deno.test("user list filters fall back to safe defaults", () => {
  const p = userListParams(new URLSearchParams("q=%20a%40b.com%20&plan=hacker&active=7d&sort=words&page=2&size=999"));
  assertEquals(p, { q: "a@b.com", plan_filter: "all", active_filter: "7d", sort_by: "words", lim: 200, off: 400 });
  assertEquals(userListParams(new URLSearchParams("")).q, null);
  assertEquals(userListParams(new URLSearchParams("page=-3")).off, 0);
});

Deno.test("subscription terms read the interval and period end", () => {
  assertEquals(
    subscriptionTerms({
      id: "s",
      status: "active",
      cancel_at_period_end: true,
      items: { data: [{ current_period_end: 1800000000, price: { recurring: { interval: "year" } } }] },
    }),
    { interval: "year", periodEnd: 1800000000, cancelAtPeriodEnd: true },
  );
  assertEquals(subscriptionTerms({ id: "s", status: "active", current_period_end: 5 }), {
    interval: null,
    periodEnd: 5,
    cancelAtPeriodEnd: false,
  });
  assertEquals(subscriptionTerms(null), { interval: null, periodEnd: null, cancelAtPeriodEnd: null });
});
