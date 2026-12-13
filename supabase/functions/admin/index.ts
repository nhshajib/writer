// Private admin dashboard API. Only accounts listed in public.admins get an answer; everyone
// else gets "Not found", the same as a route that doesn't exist. No document text is returned.
//
//   GET /admin/me                       { admin: true }
//   GET /admin/overview                 totals, plans, revenue, funnel, 30-day series
//   GET /admin/users?q&plan&active&sort&page&size
//   GET /admin/users/<id>               one account in detail
//   GET /admin/sessions?status=active|attention|failed|completed|all
//   GET /admin/audit                    the last 100 admin views

import { requireUser } from "../_shared/auth.ts";
import { syncCustomerBilling } from "../_shared/billingSync.ts";
import { adminClient } from "../_shared/env.ts";
import { HttpError, json, serve } from "../_shared/http.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { adminRouteParts, SESSION_FILTERS, userListParams, UUID_RE } from "../_shared/admin.ts";

serve(async (req) => {
  if (req.method !== "GET") throw new HttpError(404, "Not found.");
  const user = await requireUser(req, { allowIneligible: true });
  const db = adminClient();
  const { data: admin, error } = await db.from("admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (error) throw new HttpError(503, "Please try again.");
  if (!admin) throw new HttpError(404, "Not found.");
  await rateLimit(user.id, "read", { failClosed: true });

  const url = new URL(req.url);
  const parts = adminRouteParts(req.url);
  const audit = (action: string, target?: string) =>
    db.from("admin_audit").insert({ admin_id: user.id, action, target: target ?? null }).then(() => {}, () => {});

  if (parts.length === 1 && parts[0] === "me") return json({ admin: true });
  if (parts.length === 1 && parts[0] === "overview") {
    await fillMissingSubscriptionTerms();
    await audit("overview");
    return json(await rpc("admin_overview", {}));
  }
  if (parts.length === 1 && parts[0] === "users") {
    const params = userListParams(url.searchParams);
    await audit("users", params.q ? `search:${params.q}` : `${params.plan_filter}/${params.active_filter}`);
    return json(await rpc("admin_users", params));
  }
  if (parts.length === 2 && parts[0] === "users" && UUID_RE.test(parts[1])) {
    const detail = await rpc("admin_user", { uid: parts[1] });
    if (!detail) throw new HttpError(404, "No account with that ID.");
    await audit("user", parts[1]);
    return json(detail);
  }
  if (parts.length === 1 && parts[0] === "sessions") {
    const status = url.searchParams.get("status") ?? "active";
    await audit("sessions", status);
    return json({
      rows: await rpc("admin_sessions", { status_filter: SESSION_FILTERS.has(status) ? status : "active" }),
    });
  }
  if (parts.length === 1 && parts[0] === "audit") {
    const { data, error: auditError } = await db.from("admin_audit")
      .select("action,target,created_at,admin_id").order("created_at", { ascending: false }).limit(100);
    if (auditError) throw new Error(auditError.message);
    return json({ rows: data ?? [] });
  }
  throw new HttpError(404, "Not found.");
});

async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await adminClient().rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}

/** Pro accounts billed before monthly/yearly was recorded: re-read up to five from Stripe. */
async function fillMissingSubscriptionTerms(): Promise<void> {
  const secret = Deno.env.get("STRIPE_SECRET_KEY");
  if (!secret) return;
  const { data } = await adminClient().from("profiles").select("user_id,stripe_customer_id")
    .eq("plan", "pro").is("subscription_interval", null).not("stripe_customer_id", "is", null).limit(5);
  for (const row of data ?? []) {
    await syncCustomerBilling({
      owner: row.user_id,
      customer: row.stripe_customer_id,
      secret,
      expectedCustomer: row.stripe_customer_id,
      deadline: Date.now() + 8_000,
    }).catch((e) => console.warn("Subscription terms not refreshed", e instanceof Error ? e.message : e));
  }
}
