// Local stand-in for Supabase during browser tests: serves the static build
// from out/ and answers the API the pages call. Plans, progress and resumes use
// TypeWit's real server modules, so the browser sees exactly what the API
// would return. POST /__test/* endpoints move a session along.
//
// Run with: node --experimental-transform-types e2e/mock-api.ts

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { effectivePlan } from "../../supabase/functions/_shared/limits.ts";
import { readWorkWindow } from "../../supabase/functions/_shared/workWindow.ts";
import { checkAge } from "../lib/age.ts";
import { validateWritingBlocks } from "../../supabase/functions/_shared/writingBlocks.ts";
import { executionText } from "../../supabase/functions/_shared/drafting.ts";
import { planSession } from "../../supabase/functions/_shared/plan.ts";
import { computeProgress } from "../../supabase/functions/_shared/progress.ts";
import { replanPaused, type EditableSession } from "../../supabase/functions/_shared/replan.ts";
import { planResume } from "../../supabase/functions/_shared/session.ts";

const PORT = Number(process.env.MOCK_PORT ?? 54399);
const OUT = join(import.meta.dirname, "..", "out");
const TERMS = "2026-10-21";

interface Row {
  text?: string;
  text_format?: "plain" | "markdown" | "rich";
  chunk_formats?: import("../../supabase/functions/_shared/markdown.ts").ChunkFormat[] | null;
  id: string;
  user_id: string;
  connection_id: string;
  provider: "google" | "microsoft";
  document_id: string;
  document_title: string;
  document_url: string;
  status: string;
  insertion_unit: string;
  mode: string;
  word_count: number;
  total_chunks: number;
  duration_seconds: number;
  chunks: string[];
  chunk_deletions?: number[] | null;
  action_kinds?: ("insert" | "typo" | "false_start" | "backspace" | "correction")[] | null;
  source_chunks?: string[] | null;
  source_unit_ends?: number[] | null;
  chunks_written: number;
  schedule: number[];
  session_started_at: string;
  schedule_shift_seconds: number;
  paused_at: string | null;
  last_written_at: string | null;
  next_run_at: string | null;
  completed_at: string | null;
  delete_after?: string | null;
  keep_extended_at?: string | null;
  created_at: string;
  approved_at: string;
  attention: string | null;
  last_error: string | null;
  pending_index: number | null;
  pending_revision: string | null;
  pending_doc_length: number | null;
  resync_index: number;
  resync_tail: string;
  /** What the mock Google Doc contains. */
  doc: string;
  breaks: { after_index: number; start_ms: number; duration_ms: number }[];
  timing_mode: string;
  pacing: unknown;
  retry_at: string | null;
  attempts: number;
  request_id: string | null;
  lease_id: string | null;
  preflight_at: string | null;
  document_baseline_length: number | null;
  last_revision_id: string | null;
  [field: string]: unknown;
}

/** What the Word add-in may change through POST /drips/:id/engine, as on the server. */
const ENGINE_FIELDS = new Set([
  "status", "next_run_at", "lease_id", "paused_at", "completed_at", "attention", "last_error", "deadline_at",
  "chunks_written", "schedule_shift_seconds", "attempts", "pending_index", "pending_revision", "pending_doc_length",
  "retry_at", "last_revision_id", "last_written_at", "resync_index", "resync_tail", "document_baseline_length",
  "preflight_at", "conflict_runs",
]);

const drips = new Map<string, Row>();
const events = new Map<string, { kind: string; detail: Record<string, unknown>; created_at: string }[]>();
/** Requests the pages made, for assertions. */
const requests: { method: string; path: string; body: unknown }[] = [];

function log(id: string, kind: string, detail: Record<string, unknown> = {}) {
  events.get(id)!.unshift({ kind, detail, created_at: new Date().toISOString() });
}

/** As the database trigger does: a finished session is deleted 15 days after it finishes. */
function retention(row: Row) {
  const finished = ["completed", "canceled", "failed"].includes(row.status);
  if (!finished) { row.delete_after = null; row.keep_extended_at = null; return; }
  row.delete_after ??= new Date(Date.parse(row.completed_at ?? new Date().toISOString()) + 15 * 86_400_000).toISOString();
  row.keep_extended_at ??= null;
}

function view(row: Row, includeText: boolean) {
  retention(row);
  row.updated_at ??= row.created_at;
  const { chunks: _c, source_chunks: _s, chunk_deletions: _d, action_kinds: _a, source_unit_ends: _e, schedule, ...rest } = row;
  const { written_text, remaining_text, next_part, ...progress } = computeProgress(row, new Date());
  return includeText
    ? { ...rest, schedule, progress: { ...progress, written_text, remaining_text, next_part } }
    : { ...rest, progress };
}

function planFrom(body: Record<string, unknown>, seed: number) {
  return planSession({
    rhythm: body.rhythm as never,
    text: String(body.text ?? ""),
    unit: (body.insertion_unit ?? "sentence") as never,
    mode: body.mode as never,
    pacing: body.pacing as never,
    durationSeconds: Math.round(Number(body.duration_minutes) * 60),
    seed,
    plan: effectivePlan({ plan: String(profileChanges.plan ?? "pro"), day_pass_expires_at: profileChanges.day_pass_expires_at as string | null }),
    workWindow: readWorkWindow(body.work_window),
    revisionSweep: body.revision_sweep === true,
    accessExpiresAt: profileChanges.day_pass_expires_at as string | null,
    startsAt: body.start_at ? Date.parse(String(body.start_at)) : Date.now(),
    format: body.text_format === "rich" ? "rich" : body.text_format === "markdown" ? "markdown" : "plain",
  });
}

let profileChanges: Record<string, unknown> = {};
let billingRepriced = false;
let isAdmin = false;
const notifications: { id: string; drip_id: string; kind: string; title: string; body: string; read_at: string | null; created_at: string }[] = [];

const MOCK_USER = {
  id: "u1",
  aud: "authenticated",
  role: "authenticated",
  email: "me@gmail.com",
  user_metadata: {},
  app_metadata: {},
};
const DEFAULT_MOCK_EMAIL = MOCK_USER.email;

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, OPTIONS",
    ...headers,
  });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

async function api(req: IncomingMessage, res: ServerResponse, path: string) {
  const method = req.method ?? "GET";
  const body = method === "POST" || method === "PATCH" || method === "PUT" ? await readBody(req) : {};
  requests.push({ method, path, body });

  if (path.startsWith("/rest/v1/profiles")) {
    // Saved preferences stick, like the real table.
    if (method === "PATCH") Object.assign(profileChanges, body);
    const profile = {
      plan: "pro",
      subscription_status: "active",
      email_notifications: true,
      agreed_terms_version: TERMS,
      words_used_today: 0,
      usage_date: "",
      age_confirmed_at: "2026-10-01T00:00:00Z",
      birth_year: 1990,
      birth_month: 5,
      pace_presets: [],
      session_defaults: {},
      // null: the column isn't there yet (as before the migration). Tests set it to see the controls.
      marketing_opt_in: null,
      ...profileChanges,
    };
    const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    return send(res, 200, single ? profile : [profile]);
  }
  // "Run again" reads a past session's text and settings straight from the table.
  if (path === "/rest/v1/drips" && method === "GET") {
    const id = new URL(req.url ?? "/", "http://localhost").searchParams.get("id")?.replace(/^eq\./, "");
    const row = id ? drips.get(id) : undefined;
    const data = row
      ? { text: row.text ?? row.chunks.join(""), text_format: row.text_format ?? "plain", insertion_unit: row.insertion_unit, timing_mode: row.timing_mode, pacing: row.pacing }
      : null;
    const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    return send(res, 200, single ? data : data ? [data] : []);
  }
  // Updates under the bell: one per finished session, newest first.
  if (path.startsWith("/rest/v1/notifications")) {
    if (method === "PATCH") for (const n of notifications) n.read_at ??= String(body.read_at ?? new Date().toISOString());
    return send(res, 200, [...notifications].reverse());
  }
  // Saved pace presets: Pro only, like set_pace_presets.
  if (path === "/rest/v1/rpc/set_pace_presets") {
    if ((profileChanges.plan !== undefined && profileChanges.plan !== "pro")) return send(res, 400, { message: "Saved presets are part of Pro." });
    profileChanges.pace_presets = body.presets;
    return send(res, 200, body.presets);
  }
  // Session defaults, with the same rules as set_session_defaults.
  if (path === "/rest/v1/rpc/set_session_defaults") {
    const d = body.defaults as Record<string, unknown>;
    const ok = d && typeof d === "object" && Object.keys(d).every((k) => ["rhythm", "minutes", "word_grouping", "unit", "writing_blocks", "target", "mistakes", "work_window"].includes(k))
      && (d.rhythm === undefined || ["natural", "steady", "drafting"].includes(String(d.rhythm)))
      && (d.minutes === undefined || (Number.isInteger(d.minutes) && Number(d.minutes) >= 1 && Number(d.minutes) <= 10080));
    if (!ok || d.writing_blocks !== undefined && validateWritingBlocks(d.writing_blocks)) return send(res, 400, { message: "Those defaults aren't supported." });
    profileChanges.session_defaults = d;
    return send(res, 200, d);
  }
  // Private admin API: "Not found" unless /__test/admin made this account an admin.
  if (path.startsWith("/functions/v1/admin/")) {
    if (!isAdmin) return send(res, 404, { error: "Not found." });
    const route = path.slice("/functions/v1/admin/".length);
    const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const users = [
      { id: "11111111-1111-4111-8111-111111111111", email: "payer@example.com", provider: "google", created_at: new Date(Date.now() - 20 * 86400000).toISOString(),
        last_sign_in_at: new Date(Date.now() - 3600000).toISOString(), last_seen_at: new Date(Date.now() - 600000).toISOString(), label: "pro",
        subscription_interval: "year", subscription_cancel_at_period_end: false, day_pass_expires_at: null, country: "US", marketing_opt_in: true,
        sessions_started: 12, sessions_finished: 10, words_written_total: 18400, used_today: true, days_7: 5, days_30: 14, words_30d: 9200 },
      { id: "22222222-2222-4222-8222-222222222222", email: "newbie@example.com", provider: "email", created_at: new Date(Date.now() - 86400000).toISOString(),
        last_sign_in_at: new Date(Date.now() - 86400000).toISOString(), last_seen_at: null, label: "free", subscription_interval: null,
        subscription_cancel_at_period_end: null, day_pass_expires_at: null, country: null, marketing_opt_in: false, sessions_started: 0,
        sessions_finished: 0, words_written_total: 0, used_today: false, days_7: 1, days_30: 1, words_30d: 0 },
    ];
    if (route === "me") return send(res, 200, { admin: true });
    if (route === "overview") {
      return send(res, 200, {
        generated_at: new Date().toISOString(),
        users: { total: 2, new_today: 0, new_7d: 1, new_30d: 2 },
        active: { today: 1, d7: 2, d30: 2, typed_today: 1, words_today: 640, words_30d: 9200 },
        plans: { free: 1, canceled: 0, day_pass: 0, trial: 0, pro: 1, pro_monthly: 0, pro_yearly: 1, past_due: 0, cancelling: 0 },
        revenue: { mrr_estimate: 5, day_passes_30d: 2, day_pass_revenue_30d: 7.98, trials_started: 1, trials_converted: 1 },
        sessions: { running: 1, paused: 0, needs_attention: 0, failed_7d: 0, late: 0 },
        worker: { last_tick_at: new Date().toISOString(), last_cleanup_at: new Date().toISOString() },
        funnel: { signed_up: 2, connected: 1, started: 1, finished: 1, checkout: 1, paid: 1 },
        marketing_opt_in: 1,
        series: Array.from({ length: 30 }, (_, i) => ({ day: day(29 - i), signups: i % 7 === 0 ? 1 : 0, active: i % 3, words: i * 10 })),
      });
    }
    if (route === "users") {
      const search = new URL(req.url ?? "/", "http://localhost").searchParams;
      const q = (search.get("q") ?? "").toLowerCase();
      const plan = search.get("plan") ?? "all";
      const rows = users.filter((u) => (!q || u.email.includes(q)) && (plan === "all" || (plan === "paying" ? u.label !== "free" : u.label === plan)));
      return send(res, 200, { total: rows.length, rows });
    }
    if (route.startsWith("users/")) {
      const u = users.find((x) => x.id === route.slice(6));
      if (!u) return send(res, 404, { error: "No account with that ID." });
      return send(res, 200, {
        user: { id: u.id, email: u.email, provider: u.provider, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at, email_confirmed_at: u.created_at },
        profile: { label: u.label, subscription_status: u.label === "pro" ? "active" : null, subscription_interval: u.subscription_interval,
          subscription_period_end: u.label === "pro" ? new Date(Date.now() + 200 * 86400000).toISOString() : null, subscription_cancel_at_period_end: false,
          stripe_customer_id: u.label === "pro" ? "cus_test123" : null, day_pass_expires_at: null, last_seen_at: u.last_seen_at, country: u.country,
          time_zone: "America/New_York", marketing_opt_in: u.marketing_opt_in, words_used_today: 640, sessions_started: u.sessions_started,
          sessions_finished: u.sessions_finished, words_written_total: u.words_written_total, first_session_at: u.created_at, first_finished_at: null,
          agreed_terms_at: u.created_at, eligibility_blocked: false },
        connections: [{ provider: "google", account_email: u.email, created_at: u.created_at }],
        sessions: [{ id: "s1", document_title: "Essay draft", provider: "google", status: "running", attention: null, word_count: 1200, chunks_written: 30,
          total_chunks: 100, mode: "natural", created_at: new Date().toISOString(), completed_at: null, deadline_at: null, last_error: null }],
        notifications: [{ kind: "completed", title: "Your session finished", created_at: new Date().toISOString(), email_sent_at: new Date().toISOString(), read_at: null }],
        activity: [{ day: day(0), active: true, words: 640 }, { day: day(2), active: true, words: 0 }],
        day_passes: [], trial_claimed_at: u.created_at,
      });
    }
    if (route === "sessions") {
      return send(res, 200, { rows: [{ id: "s1", user_id: users[0].id, email: users[0].email, document_title: "Essay draft", provider: "google",
        status: "running", attention: null, word_count: 1200, chunks_written: 30, total_chunks: 100, mode: "natural",
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(), completed_at: null, deadline_at: null, last_error: null }] });
    }
    return send(res, 404, { error: "Not found." });
  }
  // Marketing consent, adults only, like set_marketing_consent.
  if (path === "/rest/v1/rpc/set_marketing_consent") {
    const year = Number(profileChanges.birth_year ?? 1990);
    if (body.opt_in && new Date().getUTCFullYear() - year < 19) return send(res, 400, { message: "Marketing emails are for adults only." });
    profileChanges.marketing_opt_in = Boolean(body.opt_in);
    return send(res, 200, Boolean(body.opt_in));
  }
  // The signed unsubscribe link: "valid-token" stands in for a real signature.
  if (path === "/functions/v1/marketing/unsubscribe") {
    if (body.t !== "valid-token") return send(res, 400, { error: "This unsubscribe link isn't valid." });
    profileChanges.marketing_opt_in = false;
    return send(res, 200, { unsubscribed: true });
  }
  // Persist accepted terms like the real RPC; later profile refreshes must see them.
  if (path === "/rest/v1/rpc/agree_to_terms") {
    if (body.version !== TERMS) return send(res, 400, { message: "Please accept the current terms version." });
    profileChanges.agreed_terms_version = TERMS;
    return send(res, 200, null);
  }
  // The age check, with the same rules as the database's confirm_age.
  if (path === "/rest/v1/rpc/confirm_age") {
    const check = checkAge(String(body.country), Number(body.birth_year), Number(body.birth_month));
    if (check === "too_young") return send(res, 200, "too_young");
    if (check === "guardian" && !body.guardian) return send(res, 200, "guardian_needed");
    Object.assign(profileChanges, { age_confirmed_at: new Date().toISOString(), birth_year: body.birth_year, birth_month: body.birth_month });
    return send(res, 200, "ok");
  }
  if (path.startsWith("/rest/v1/")) return send(res, 200, []);
  // Enough of Supabase Auth for password sign-in and the password-reset link.
  if (path === "/auth/v1/user") return send(res, 200, MOCK_USER);
  if (path === "/auth/v1/token") {
    return send(res, 200, {
      access_token: "e2e-token",
      refresh_token: "e2e-refresh",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: MOCK_USER,
    });
  }
  if (path.startsWith("/auth/v1/")) return send(res, 200, {});

  // Billing: Stripe's test card and made-up invoices, never real payment data.
  if (path === "/functions/v1/billing/summary" || path === "/functions/v1/billing/reprice") {
    // The test subscription starts on an older, higher yearly price until it is moved.
    if (path.endsWith("/reprice")) billingRepriced = true;
    const day = 86_400;
    const now = Math.floor(Date.now() / 1000);
    return send(res, 200, {
      email: MOCK_USER.email,
      subscription: { status: "active", interval: "year", amount: billingRepriced ? 6000 : 10800, currency: "usd", period_start: now - 30 * day, period_end: now + 335 * day, cancel_at_period_end: false, trial_end: null },
      current_price: { amount: 6000, currency: "usd", interval: "year" },
      outdated_price: !billingRepriced,
      card: { brand: "visa", last4: "4242", exp_month: 8, exp_year: 2030 },
      invoices: [0, 1].map((n) => ({
        id: `in_test_${n}`, number: `TEST-000${n + 1}`, created: now - (30 + 365 * n) * day, amount: 6000, currency: "usd", status: "paid",
        description: "1 × TypeWit Pro (yearly)", url: `https://invoice.example.test/${n}`, pdf: `https://invoice.example.test/${n}.pdf`,
      })),
    }, { "Cache-Control": "no-store" });
  }
  if (path === "/functions/v1/billing/portal") return send(res, 200, { url: `/__test/portal?flow=${String(body.flow ?? "")}` });

  const parts = path.replace(/^\/functions\/v1\/drips\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "client-errors") return send(res, 200, { accepted: true });
  if (parts[0] === "account" && parts[1] === "delete") {
    if (String(body.confirm_email ?? "").toLowerCase() !== MOCK_USER.email) {
      return send(res, 400, { error: "Type your account's email address to confirm." });
    }
    const status = Object.hasOwn(profileChanges, "subscription_status") ? profileChanges.subscription_status : "active";
    if (status && !["canceled", "incomplete_expired"].includes(String(status)) && body.cancel_subscription !== true) {
      return send(res, 409, { error: "To delete now, select End Pro now in the confirmation, or cancel Pro in Plan & billing first." });
    }
    drips.clear();
    return send(res, 200, { deleted: true });
  }
  if (parts[0] === "connections" && parts[1] === "microsoft") {
    return send(res, 201, { connection: { id: "m1", provider: "microsoft", account_email: "me@gmail.com" } });
  }
  if (parts[0] === "connections" && parts[2] === "picker") {
    return send(res, 200, { access_token: "picker-token", app_id: "654277390095", api_key: null });
  }
  if (parts[0] === "connections") {
    return send(res, 200, { connections: [{ id: "c1", provider: "google", account_email: "me@gmail.com", connected: true }] });
  }
  if (parts.length === 0 && method === "GET") {
    return send(res, 200, { drips: [...drips.values()].map((d) => view(d, false)) });
  }
  if (parts[0] === "headings") {
    if ((profileChanges.plan !== undefined && profileChanges.plan !== "pro")) return send(res, 403, { error: "Adding text under a heading is part of Pro." });
    return send(res, 200, {
      headings: [
        { id: "h.intro", text: "Introduction", level: 1 },
        { id: "h.method", text: "Method", level: 2 },
        { id: "h.results", text: "Results", level: 1 },
      ],
    });
  }
  if (parts[0] === "plan") {
    const plan = planFrom(body, typeof body.schedule_seed === "number" ? body.schedule_seed : Math.floor(Math.random() * 2 ** 32));
    const { units, source_chunks, chunk_formats: _f, ...rest } = plan;
    return send(res, 200, { plan: { ...rest, unit_count: units.length, unit_lengths: units.map((u) => u.length), source_unit_count: source_chunks.length, source_unit_lengths: source_chunks.map((u) => u.length) } });
  }
  if (parts[0] === "check") {
    const report = {
      ok: true,
      problem: null,
      message: "Connection works. Nothing in the document was changed.",
      checks: [
        { key: "account", label: "Google account", ok: true, detail: "Access works." },
        body.document_id
          ? { key: "document", label: "Document", ok: true, detail: "Opened." }
          : { key: "document", label: "Document", ok: null, detail: "A new document is created when you start." },
      ],
      content_unchanged: true,
      checked_at: new Date().toISOString(),
    };
    return send(res, 200, { report });
  }
  if (parts[0] === "clear") {
    let deleted = 0;
    for (const [id, row] of drips) {
      if (["completed", "canceled", "failed"].includes(row.status)) {
        drips.delete(id);
        deleted++;
      }
    }
    return send(res, 200, { deleted });
  }
  if (parts.length === 0 && method === "POST" && (profileChanges.plan !== undefined && profileChanges.plan !== "pro") && body.start_at) {
    return send(res, 403, { error: "Starting a session later is part of Pro. Start it now, or upgrade to schedule it." });
  }
  if (parts.length === 0 && method === "POST") {
    const existing = [...drips.values()].find((d) => body.request_id && d.request_id === body.request_id);
    if (existing) return send(res, 200, { drip: view(existing, false), duplicate: true });
    const plan = planFrom(body, Number(body.schedule_seed ?? 1));
    if (!plan.ok) return send(res, 422, { error: plan.problems[0].message, problems: plan.problems });
    const id = `00000000-0000-4000-8000-${String(drips.size + 1).padStart(12, "0")}`;
    const now = new Date().toISOString();
    const startAt = typeof body.start_at === "string" ? body.start_at : null;
    const word = body.connection_id === "m1";
    const row: Row = {
      id,
      user_id: "u1",
      text: String(body.text ?? ""),
      text_format: (body.text_format ?? "plain") as Row["text_format"],
      chunk_formats: plan.chunk_formats,
      work_window: body.work_window ?? null,
      access_expires_at: profileChanges.day_pass_expires_at ?? null,
      connection_id: word ? "m1" : "c1",
      provider: word ? "microsoft" : "google",
      document_id: word ? String(body.document_id) : "doc1",
      document_title: String(body.document_title ?? body.new_document_title ?? "Essay"),
      document_url: word ? String(body.document_id) : "https://docs.google.com/document/d/doc1/edit",
      status: "scheduled",
      insertion_unit: String(body.insertion_unit ?? "sentence"),
      mode: String(body.mode ?? "scheduled"),
      word_count: plan.words,
      total_chunks: plan.units.length,
      duration_seconds: plan.duration_seconds,
      chunks: plan.units,
      chunk_deletions: plan.chunk_deletions,
      action_kinds: plan.action_kinds,
      source_chunks: plan.source_chunks,
      source_unit_ends: plan.source_unit_ends,
      chunks_written: 0,
      schedule: plan.schedule,
      session_started_at: startAt ?? now,
      schedule_shift_seconds: 0,
      paused_at: null,
      last_written_at: null,
      next_run_at: startAt ? new Date(Date.parse(startAt) + plan.schedule[0]).toISOString() : now,
      completed_at: null,
      created_at: now,
      approved_at: now,
      attention: null,
      last_error: null,
      pending_index: null,
      pending_revision: null,
      pending_doc_length: null,
      resync_index: 0,
      resync_tail: "",
      doc: "",
      breaks: plan.breaks,
      timing_mode: body.mode === "as_soon_as_possible" ? "asap" : plan.pacing?.timing ?? "duration",
      pacing: plan.pacing,
      retry_at: null,
      attempts: 0,
      request_id: (body.request_id as string) ?? null,
      lease_id: null,
      preflight_at: null,
      document_baseline_length: null,
      last_revision_id: null,
    };
    drips.set(id, row);
    events.set(id, []);
    log(id, "approved");
    log(id, "created", { finish_at: new Date(Date.now() + plan.schedule.at(-1)!).toISOString() });
    return send(res, 201, { drip: view(row, false) });
  }

  const row = drips.get(parts[0]);
  if (!row) return send(res, 404, { error: "Drip not found." });
  if (parts.length === 1) return send(res, 200, { drip: view(row, true), events: events.get(row.id) });

  const now = Date.now();
  switch (parts[1]) {
    case "playback": {
      if (profileChanges.plan !== undefined && profileChanges.plan !== "pro") return send(res, 403, { error: "Session playback is part of Pro." });
      return send(res, 200, { playback: { chunks: row.chunks.slice(0, row.chunks_written), deletions: (row.chunk_deletions ?? row.chunks.map(() => 0)).slice(0, row.chunks_written), schedule: row.schedule.slice(0, row.chunks_written), starts_at: row.session_started_at, recorded_actions: row.chunks_written, breaks: row.breaks?.filter(b => b.after_index < row.chunks_written), timing: "planned" } });
    }
    case "settings": {
      if ((profileChanges.plan !== undefined && profileChanges.plan !== "pro")) return send(res, 403, { error: "Editing paused sessions is a Pro feature." });
      if (row.status !== "paused") return send(res, 409, { error: "Pause the session before editing." });
      if (body.updated_at !== row.updated_at) return send(res, 409, { error: "The session changed. Reload it." });
      if (body.preview !== true && body.confirmed !== true) return send(res, 400, { error: "Approve the changes." });
      try {
        const editable = { ...row, text: row.text ?? (row.source_chunks ?? row.chunks).join("") } as unknown as EditableSession;
        const patch = replanPaused(editable, { unit: body.insertion_unit as never, seed: 42, pacing: body.pacing as never, workWindow: readWorkWindow(body.work_window), revisionSweep: body.revision_sweep === true }, body.remaining_text as string | undefined, body.remaining_text_format as never);
        if (body.preview === true) return send(res, 200, { preview: { finish_at: new Date(Date.parse(patch.deadline_at) + Math.max(0, now - Date.parse(row.paused_at!))).toISOString(), remaining_breaks: patch.breaks.filter(b => b.kind === "block" && b.after_index >= row.chunks_written - 1).length } });
        Object.assign(row, patch, { updated_at: new Date(now).toISOString(), word_count: patch.source_chunks.join("").match(/\S+/g)?.length ?? 0 });
        log(row.id, "settings_updated");
        return send(res, 200, { drip: view(row, false) });
      } catch (e) { return send(res, 422, { error: e instanceof Error ? e.message : "Cannot save settings." }); }
    }
    case "pause":
      Object.assign(row, { status: "paused", paused_at: new Date(now).toISOString(), attention: null });
      log(row.id, "paused", { by: "user" });
      return send(res, 200, { drip: view(row, false) });
    case "check": {
      // Like the server: the document must still end with the text TypeWit entered.
      const expected = executionText(row.chunks, row.chunk_deletions, 0, row.chunks_written);
      if (!row.doc.endsWith(expected)) {
        const message = "The end of the document no longer matches what TypeWit entered, so the insertion point is uncertain.";
        return send(res, 200, {
          report: {
            ok: false,
            problem: "location_uncertain",
            message,
            checks: [
              { key: "account", label: "Google account", ok: true, detail: "Access works." },
              { key: "document", label: "Document", ok: true, detail: "Opened." },
              { key: "editable", label: "Editing", ok: true, detail: "Edits are allowed (checked without changing anything)." },
              { key: "location", label: "Insertion point", ok: false, detail: message },
            ],
            content_unchanged: true,
            checked_at: new Date().toISOString(),
            location: { expected_end: expected.slice(-160), document_end: row.doc.slice(-160) },
          },
        });
      }
      return send(res, 200, {
        report: {
          ok: true,
          problem: null,
          message: "Connection works. Nothing in the document was changed.",
          checks: [
            { key: "account", label: "Google account", ok: true, detail: "Access works." },
            { key: "document", label: "Document", ok: true, detail: "Opened." },
            { key: "editable", label: "Editing", ok: true, detail: "Edits are allowed (checked without changing anything)." },
            { key: "location", label: "Insertion point", ok: true, detail: "The document ends with the text TypeWit entered." },
          ],
          content_unchanged: true,
          checked_at: new Date().toISOString(),
        },
      });
    }
    case "keep": {
      retention(row);
      if (!row.delete_after) return send(res, 409, { error: "Only finished sessions are deleted, so this one doesn't need keeping." });
      if (row.keep_extended_at) return send(res, 409, { error: "This session has already been kept for 30 more days." });
      row.delete_after = new Date(Math.max(Date.parse(row.delete_after), Date.now()) + 30 * 86_400_000).toISOString();
      row.keep_extended_at = new Date().toISOString();
      return send(res, 200, { delete_after: row.delete_after, keep_extended_at: row.keep_extended_at });
    }
    case "delete":
      if (!["completed", "canceled", "failed"].includes(row.status)) return send(res, 409, { error: "Stop the session before deleting it." });
      drips.delete(row.id);
      return send(res, 200, { deleted: 1 });
    case "cancel":
      Object.assign(row, { status: "canceled" });
      log(row.id, "canceled");
      return send(res, 200, { drip: view(row, false) });
    case "engine":
      try {
        return engine(res, row, body);
      } catch (error) {
        return send(res, 400, { error: String(error) });
      }
    case "resume": {
      // The Word add-in sends the document's text; Google documents are read by the server.
      const text = row.provider === "microsoft"
        ? String((body.document as { text?: string } | undefined)?.text ?? "")
        : `${row.doc}\n`;
      const result = planResume(row, now, { revisionId: "r2", text }, body);
      if (!result.ok) return send(res, 409, { error: result.message, attention: result.attention });
      Object.assign(row, result.patch);
      log(row.id, "resumed", result.detail);
      return send(res, 200, { drip: view(row, false) });
    }
  }
  return send(res, 404, { error: "Not found." });
}

/** The Word add-in's store, with the server's rules: claim by document, lease-guarded updates, guarded confirms. */
function engine(res: ServerResponse, row: Row, body: Record<string, unknown>) {
  if (row.provider !== "microsoft") return send(res, 409, { error: "This session runs on TypeWit's servers." });
  const patchOf = (raw: unknown) => {
    const patch = raw as Record<string, unknown>;
    for (const key of Object.keys(patch)) if (!ENGINE_FIELDS.has(key)) throw new Error(`can't change ${key}`);
    return patch;
  };
  const now = Date.now();
  switch (body.op) {
    case "claim": {
      if (body.document_id !== row.document_id) return send(res, 409, { error: "This session belongs to a different Word document." });
      const due = row.next_run_at !== null && Date.parse(row.next_run_at) <= now + 60_000;
      if (["scheduled", "running"].includes(row.status) && due) {
        Object.assign(row, { status: "running", next_run_at: new Date(now + 240_000).toISOString(), lease_id: crypto.randomUUID() });
        return send(res, 200, { row, status: row.status, next_run_at: row.next_run_at });
      }
      return send(res, 200, { row: null, status: row.status, next_run_at: row.next_run_at });
    }
    case "control":
      return send(res, 200, { status: row.status, lease_id: row.lease_id });
    case "update": {
      const patch = patchOf(body.patch);
      const ok = row.lease_id === body.lease && row.status === "running";
      if (ok) Object.assign(row, patch);
      return send(res, 200, { ok });
    }
    case "confirm": {
      const patch = patchOf(body.patch);
      const ok = row.chunks_written === body.expected && ["running", "paused"].includes(row.status);
      if (ok) Object.assign(row, patch);
      return send(res, 200, { ok });
    }
    case "log":
      for (const e of (body.events as { kind: string; detail: Record<string, unknown> }[]) ?? []) log(row.id, e.kind, e.detail);
      return send(res, 200, { logged: true });
  }
  return send(res, 400, { error: "Unknown op." });
}

/** Test hooks: move a session along without waiting for real time. */
async function testHook(req: IncomingMessage, res: ServerResponse, path: string) {
  const body = await readBody(req);
  if (path === "/__test/requests") return send(res, 200, { requests });
  if (path === "/__test/admin") {
    isAdmin = Boolean(body.admin);
    return send(res, 200, {});
  }
  if (path === "/__test/reset") {
    drips.clear();
    events.clear();
    requests.length = 0;
    profileChanges = {};
    MOCK_USER.email = DEFAULT_MOCK_EMAIL;
    billingRepriced = false;
    isAdmin = false;
    notifications.length = 0;
    return send(res, 200, {});
  }
  // Start from a profile that hasn't answered the age questions (e.g. after Google sign-in).
  if (path === "/__test/user-email") {
    if (typeof body.email !== "string" || !body.email.endsWith(".invalid")) return send(res, 400, { error: "Use a synthetic .invalid fixture address." });
    MOCK_USER.email = body.email;
    return send(res, 200, {});
  }
  if (path === "/__test/profile") {
    Object.assign(profileChanges, body);
    return send(res, 200, {});
  }
  const row = drips.get(String(body.id));
  if (!row) return send(res, 404, { error: "no such drip" });
  if (path === "/__test/advance") {
    const to = Math.min(row.total_chunks, Number(body.written));
    for (let i = row.chunks_written; i < to; i++) {
      const at = new Date().toISOString();
      log(row.id, "chunk_written", {
        index: i,
        written: i + 1,
        total: row.total_chunks,
        chars: row.chunks[i].length,
        planned_at: at,
        actual_at: at,
        late_seconds: 0,
      });
    }
    Object.assign(row, { chunks_written: to, doc: executionText(row.chunks, row.chunk_deletions, 0, to), status: to >= row.total_chunks ? "completed" : "running", last_written_at: new Date().toISOString() });
    if (row.status === "completed") {
      row.completed_at = new Date().toISOString();
      log(row.id, "completed", { text_at_end_matches: true, provider_revisions: { count: 4, in_window: 3 } });
      notifications.push({
        id: `n${notifications.length + 1}`, drip_id: row.id, kind: "drip_completed", title: `"${row.document_title}" is finished`,
        body: `All ${row.word_count} words are in the document.`, read_at: null, created_at: new Date().toISOString(),
      });
    }
  }
  // Move a finished session's deletion date to `days` from now.
  if (path === "/__test/expire") {
    retention(row);
    row.delete_after = new Date(Date.now() + Number(body.days ?? 2) * 86_400_000).toISOString();
    return send(res, 200, {});
  }
  // Someone types in the document after TypeWit's text.
  if (path === "/__test/type") {
    row.doc += String(body.text ?? "");
    return send(res, 200, {});
  }
  // Writing stops on an error the session can't recover from.
  if (path === "/__test/fail") {
    Object.assign(row, { status: "failed", attention: null, last_error: String(body.message ?? "Google Docs refused the change.") });
    log(row.id, "failed", { message: row.last_error });
  }
  if (path === "/__test/attention") {
    Object.assign(row, {
      status: "paused",
      paused_at: new Date().toISOString(),
      attention: body.attention,
      last_error: String(body.message ?? "Needs attention."),
      pending_index: body.attention === "confirm_last_part" ? row.chunks_written : null,
      pending_revision: "r1",
    });
    // The interrupted part did land, but repeated text means the document alone can't tell.
    if (body.attention === "confirm_last_part") row.doc += row.chunks[row.chunks_written];
    log(row.id, "attention", { reason: body.attention, message: row.last_error });
    log(row.id, "paused", { by: "system", reason: body.attention });
  }
  return send(res, 200, { drip: view(row, true) });
}

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain",
  ".json": "application/json",
};

async function staticFile(res: ServerResponse, path: string) {
  const safe = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, "");
  for (const candidate of [join(OUT, safe), join(OUT, safe, "index.html"), join(OUT, `${safe}.html`)]) {
    try {
      if ((await stat(candidate)).isFile()) {
        res.writeHead(200, { "Content-Type": TYPES[extname(candidate)] ?? "application/octet-stream" });
        return res.end(await readFile(candidate));
      }
    } catch { /* try the next candidate */ }
  }
  res.writeHead(404, { "Content-Type": "text/html" });
  res.end(await readFile(join(OUT, "404.html")).catch(() => "Not found"));
}

createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  if (req.method === "OPTIONS") return send(res, 204, {});
  if (path.startsWith("/__test/")) return void testHook(req, res, path);
  if (/^\/(rest|auth|functions|realtime)\/v1\//.test(path)) return void api(req, res, path);
  return void staticFile(res, path);
}).listen(PORT, () => console.log(`mock api on http://localhost:${PORT}`));
