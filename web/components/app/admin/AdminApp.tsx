"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import { ApiError, api } from "@/lib/api";
import {
  ADMIN_PATH,
  ACTIVE_FILTERS, type AdminOverview, type AdminSession, type AdminUserDetail, type AdminUserRow, ago, dateTime,
  money, num, pct, PLAN_FILTERS, planBadge, providerLabel, shortDate, SORTS, toCsv,
} from "@/lib/admin";

type Tab = "overview" | "users" | "sessions";
const TABS: { key: Tab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "users", label: "Users" },
  { key: "sessions", label: "Sessions" },
];

/** The private admin dashboard. Anyone who isn't an admin sees the same page as a missing one. */
export function AdminApp() {
  const params = useSearchParams();
  const router = useRouter();
  const [access, setAccess] = useState<"checking" | "yes" | "no" | "error">("checking");
  const tab = (TABS.some((t) => t.key === params.get("tab")) ? params.get("tab") : "overview") as Tab;
  const userId = params.get("user");

  useEffect(() => {
    api<{ admin: boolean }>("admin/me")
      .then((r) => setAccess(r.admin ? "yes" : "no"))
      .catch((e) => setAccess(e instanceof ApiError && (e.status === 404 || e.status === 403) ? "no" : "error"));
  }, []);

  const go = useCallback((next: { tab?: Tab; user?: string | null }) => {
    const q = new URLSearchParams();
    const t = next.tab ?? tab;
    if (t !== "overview") q.set("tab", t);
    if (next.user) q.set("user", next.user);
    router.push(`${ADMIN_PATH}${q.size ? `?${q}` : ""}`);
  }, [router, tab]);

  if (access === "checking") return <p className="muted" role="status">Loading…</p>;
  if (access === "no") {
    return (
      <div className="empty admin-missing">
        <h1>Page not found</h1>
        <p className="muted">This page doesn&apos;t exist.</p>
        <Link className="btn btn-secondary" href="/app/">Go to your dashboard</Link>
      </div>
    );
  }
  if (access === "error") return <div className="alert alert-error" role="alert">The admin data couldn&apos;t be loaded. Refresh to try again.</div>;

  return (
    <div className="admin">
      <div className="page-head">
        <div>
          <h1>Admin</h1>
          <p>Private. Only accounts on the admin list can open this page, and every view is logged.</p>
        </div>
      </div>
      {userId ? (
        <UserDetail id={userId} onBack={() => go({ user: null })} />
      ) : (
        <>
          <div className="seg admin-tabs" role="tablist" aria-label="Admin sections"
            style={{ "--n": TABS.length, "--i": TABS.findIndex((t) => t.key === tab) } as React.CSSProperties}>
            {TABS.map((t) => (
              <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} aria-pressed={tab === t.key}
                onClick={() => go({ tab: t.key })}>{t.label}</button>
            ))}
          </div>
          {tab === "overview" && <Overview onOpenUsers={() => go({ tab: "users" })} />}
          {tab === "users" && <Users onOpen={(id) => go({ user: id })} />}
          {tab === "sessions" && <Sessions onOpen={(id) => go({ user: id })} />}
        </>
      )}
    </div>
  );
}

function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(() => {
    if (!path) return;
    setLoading(true);
    setError(null);
    api<T>(path)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load this."))
      .finally(() => setLoading(false));
  }, [path]);
  useEffect(load, [load]);
  return { data, error, loading, reload: load };
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="admin-stat">
      <dt>{label}</dt>
      <dd>{value}{note && <small>{note}</small>}</dd>
    </div>
  );
}

function Overview({ onOpenUsers }: { onOpenUsers: () => void }) {
  const { data: o, error, loading, reload } = useLoad<AdminOverview>("admin/overview");
  if (error) return <div className="alert alert-error" role="alert">{error}</div>;
  if (!o) return <p className="muted" role="status">{loading ? "Loading…" : ""}</p>;
  const tickAge = o.worker?.last_tick_at ? (Date.now() - Date.parse(o.worker.last_tick_at)) / 1000 : Infinity;
  const steps: [string, number][] = [
    ["Signed up", o.funnel.signed_up],
    ["Connected a document", o.funnel.connected],
    ["Started a session", o.funnel.started],
    ["Finished a session", o.funnel.finished],
    ["Opened checkout", o.funnel.checkout],
    ["Paid (trial, Pro or Day Pass)", o.funnel.paid],
  ];
  const proUnknown = o.plans.pro - o.plans.pro_monthly - o.plans.pro_yearly;
  return (
    <div className="admin-overview">
      <div className="admin-refresh">
        <span className="small muted">Updated {ago(o.generated_at)}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={reload} disabled={loading}>
          <Icon.refresh /> Refresh
        </button>
      </div>

      <div className="admin-grid">
        <section className="card" aria-labelledby="ov-users">
          <h2 id="ov-users" className="card-title">Users</h2>
          <dl className="admin-stats">
            <Stat label="Total" value={num(o.users.total)} />
            <Stat label="New today" value={num(o.users.new_today)} />
            <Stat label="New, 7 days" value={num(o.users.new_7d)} />
            <Stat label="New, 30 days" value={num(o.users.new_30d)} />
          </dl>
        </section>
        <section className="card" aria-labelledby="ov-active">
          <h2 id="ov-active" className="card-title">Active</h2>
          <dl className="admin-stats">
            <Stat label="Today" value={num(o.active.today)} note={pct(o.active.today, o.users.total) + " of users"} />
            <Stat label="7 days" value={num(o.active.d7)} note={pct(o.active.d7, o.users.total)} />
            <Stat label="30 days" value={num(o.active.d30)} note={pct(o.active.d30, o.users.total)} />
            <Stat label="Words typed today" value={num(o.active.words_today)} note={`${num(o.active.typed_today)} ${o.active.typed_today === 1 ? "person" : "people"}`} />
          </dl>
        </section>
        <section className="card" aria-labelledby="ov-plans">
          <h2 id="ov-plans" className="card-title">Plans</h2>
          <dl className="admin-stats">
            <Stat label="Pro" value={num(o.plans.pro)}
              note={`${num(o.plans.pro_monthly)} monthly · ${num(o.plans.pro_yearly)} yearly${proUnknown > 0 ? ` · ${proUnknown} not yet known` : ""}`} />
            <Stat label="On trial" value={num(o.plans.trial)} />
            <Stat label="Day Pass now" value={num(o.plans.day_pass)} />
            <Stat label="Free" value={num(o.plans.free + o.plans.canceled)} note={o.plans.canceled ? `${o.plans.canceled} cancelled Pro` : undefined} />
          </dl>
          {(o.plans.past_due > 0 || o.plans.cancelling > 0) && (
            <p className="small mt-2">
              {o.plans.past_due > 0 && <span className="badge badge-red">{o.plans.past_due} payment failed</span>}{" "}
              {o.plans.cancelling > 0 && <span className="badge badge-amber">{o.plans.cancelling} cancelling at period end</span>}
            </p>
          )}
        </section>
        <section className="card" aria-labelledby="ov-money">
          <h2 id="ov-money" className="card-title">Revenue</h2>
          <dl className="admin-stats">
            <Stat label="Monthly recurring" value={money(o.revenue.mrr_estimate)} note="Estimate from Pro plans" />
            <Stat label="Day Passes, 30 days" value={num(o.revenue.day_passes_30d)} note={money(o.revenue.day_pass_revenue_30d)} />
            <Stat label="Trials started" value={num(o.revenue.trials_started)} />
            <Stat label="Trials now Pro" value={num(o.revenue.trials_converted)} note={pct(o.revenue.trials_converted, o.revenue.trials_started)} />
          </dl>
        </section>
      </div>

      <div className="admin-grid admin-grid-2">
        <section className="card" aria-labelledby="ov-funnel">
          <div className="card-head">
            <h2 id="ov-funnel">From sign-up to paid</h2>
            <button type="button" className="link-btn small" onClick={onOpenUsers}>See users</button>
          </div>
          <ol className="admin-funnel">
            {steps.map(([label, n]) => (
              <li key={label}>
                <span className="admin-funnel-label">{label}</span>
                <span className="admin-funnel-bar" aria-hidden="true"><span style={{ width: pct(n, o.funnel.signed_up) === "—" ? "0%" : pct(n, o.funnel.signed_up) }} /></span>
                <span className="admin-funnel-num">{num(n)} <span className="muted">{pct(n, o.funnel.signed_up)}</span></span>
              </li>
            ))}
          </ol>
          <p className="small muted mt-2">Counted over all time. Sessions started before activity tracking began count only if they still exist.</p>
        </section>
        <section className="card" aria-labelledby="ov-chart">
          <h2 id="ov-chart" className="card-title">Last 30 days</h2>
          <Bars title="Sign-ups per day" values={o.series.map((d) => d.signups)} days={o.series.map((d) => d.day)} />
          <Bars title="Active people per day" values={o.series.map((d) => d.active)} days={o.series.map((d) => d.day)} />
        </section>
      </div>

      <section className="card" aria-labelledby="ov-health">
        <h2 id="ov-health" className="card-title">Sessions and scheduler</h2>
        <dl className="admin-stats admin-stats-wide">
          <Stat label="Typing now" value={num(o.sessions.running)} />
          <Stat label="Paused" value={num(o.sessions.paused)} />
          <Stat label="Waiting for the user" value={num(o.sessions.needs_attention)} />
          <Stat label="Failed, 7 days" value={num(o.sessions.failed_7d)} />
          <Stat label="Running late" value={num(o.sessions.late)} />
          <Stat label="Scheduler" value={tickAge < 180 ? "Running" : "Not running"} note={`Last run ${ago(o.worker?.last_tick_at)}`} />
          <Stat label="Marketing opt-ins" value={num(o.marketing_opt_in)} />
        </dl>
      </section>
    </div>
  );
}

/** A small bar chart with an accessible table behind it. */
function Bars({ title, values, days }: { title: string; values: number[]; days: string[] }) {
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  return (
    <figure className="admin-bars">
      <figcaption><span>{title}</span><span className="muted small">{num(total)} total · peak {num(Math.max(0, ...values))}</span></figcaption>
      <div className="admin-bars-plot" aria-hidden="true">
        {values.map((v, i) => (
          <span key={days[i]} title={`${shortDate(days[i])}: ${v}`} style={{ height: `${Math.max(v ? 6 : 2, (v / max) * 100)}%` }} data-zero={v === 0 || undefined} />
        ))}
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>{values.map((v, i) => <tr key={days[i]}><th scope="row">{days[i]}</th><td>{v}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

function PlanBadge({ label, interval }: { label: AdminUserRow["label"]; interval?: string | null }) {
  const b = planBadge(label, interval);
  return <span className={`badge ${b.tone}`}>{b.text}</span>;
}

const PAGE = 50;

function Users({ onOpen }: { onOpen: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [plan, setPlan] = useState("all");
  const [active, setActive] = useState("any");
  const [sort, setSort] = useState("joined");
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => { setQuery(q.trim()); setPage(0); }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const qs = (p: number, size = PAGE) => new URLSearchParams({ q: query, plan, active, sort, page: String(p), size: String(size) });
  const { data, error, loading } = useLoad<{ total: number; rows: AdminUserRow[] }>(`admin/users?${qs(page)}`);

  async function exportCsv() {
    setExporting(true);
    try {
      const rows: AdminUserRow[] = [];
      for (let p = 0; p < 50; p++) {
        const r = await api<{ total: number; rows: AdminUserRow[] }>(`admin/users?${qs(p, 200)}`);
        rows.push(...r.rows);
        if (rows.length >= r.total || r.rows.length === 0) break;
      }
      const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `typewit-users-${new Date().toISOString().slice(0, 10)}.csv` });
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  }

  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  return (
    <section aria-label="Users">
      <div className="admin-filters">
        <label className="admin-search">
          <span className="sr-only">Search by email or account ID</span>
          <span className="input-icon"><Icon.search />
            <input type="search" placeholder="Search email or ID" value={q} onChange={(e) => setQ(e.target.value)} />
          </span>
        </label>
        <label><span className="sr-only">Plan</span>
          <select value={plan} onChange={(e) => { setPlan(e.target.value); setPage(0); }}>
            {PLAN_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </label>
        <label><span className="sr-only">Activity</span>
          <select value={active} onChange={(e) => { setActive(e.target.value); setPage(0); }}>
            {ACTIVE_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </label>
        <label><span className="sr-only">Sort</span>
          <select value={sort} onChange={(e) => { setSort(e.target.value); setPage(0); }}>
            {SORTS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-secondary btn-sm" onClick={exportCsv} disabled={exporting || !total}>
          {exporting ? "Exporting…" : "Export CSV"}
        </button>
      </div>
      <p className="small muted" aria-live="polite">{loading ? "Loading…" : `${num(total)} account${total === 1 ? "" : "s"}`}</p>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div className="table-wrap">
        {data && data.rows.length === 0 ? <div className="empty"><p>No accounts match.</p></div> : (
          <table className="table admin-table">
            <thead>
              <tr>
                <th scope="col">Account</th><th scope="col">Plan</th><th scope="col">Joined</th><th scope="col">Last active</th>
                <th scope="col" className="num">Today</th><th scope="col" className="num">Days, 7d</th><th scope="col" className="num">Days, 30d</th>
                <th scope="col" className="num">Sessions</th><th scope="col" className="num">Words, 30d</th>
              </tr>
            </thead>
            <tbody>
              {data?.rows.map((u) => (
                <tr key={u.id}>
                  <td>
                    <button type="button" className="link-btn admin-email" onClick={() => onOpen(u.id)}>{u.email ?? "(no email)"}</button>
                    <span className="small muted"> {providerLabel(u.provider)}{u.country ? ` · ${u.country}` : ""}</span>
                  </td>
                  <td><PlanBadge label={u.label} interval={u.subscription_interval} /></td>
                  <td title={dateTime(u.created_at)}>{shortDate(u.created_at)}</td>
                  <td title={dateTime(u.last_seen_at ?? u.last_sign_in_at)}>{ago(u.last_seen_at ?? u.last_sign_in_at)}</td>
                  <td className="num">{u.used_today ? <span className="admin-yes">Yes</span> : <span className="muted">—</span>}</td>
                  <td className="num">{u.days_7}</td>
                  <td className="num">{u.days_30}</td>
                  <td className="num">{num(u.sessions_started)}</td>
                  <td className="num">{num(u.words_30d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {pages > 1 && (
        <nav className="admin-pager" aria-label="Pages">
          <button type="button" className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="small muted">Page {page + 1} of {pages}</span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </nav>
      )}
    </section>
  );
}

const SESSION_FILTERS = [
  { key: "active", label: "Running or paused" },
  { key: "attention", label: "Waiting for user" },
  { key: "failed", label: "Failed" },
  { key: "completed", label: "Finished" },
  { key: "all", label: "All" },
];

function statusText(s: AdminSession): { text: string; tone: string } {
  if (s.attention && s.status !== "completed" && s.status !== "canceled") return { text: "Waiting for user", tone: "badge-amber" };
  switch (s.status) {
    case "running": case "scheduled": return { text: "Typing", tone: "badge-blue" };
    case "paused": return { text: "Paused", tone: "" };
    case "completed": return { text: "Finished", tone: "badge-green" };
    case "failed": return { text: "Failed", tone: "badge-red" };
    default: return { text: "Cancelled", tone: "" };
  }
}

function SessionRows({ rows, onOpen }: { rows: AdminSession[]; onOpen?: (id: string) => void }) {
  if (!rows.length) return <div className="empty"><p>No sessions here.</p></div>;
  return (
    <table className="table admin-table">
      <thead>
        <tr>
          {onOpen && <th scope="col">Account</th>}
          <th scope="col">Document</th><th scope="col">Status</th><th scope="col" className="num">Progress</th>
          <th scope="col" className="num">Words</th><th scope="col">Started</th><th scope="col">Problem</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => {
          const st = statusText(s);
          return (
            <tr key={s.id}>
              {onOpen && <td>{s.user_id ? <button type="button" className="link-btn admin-email" onClick={() => onOpen(s.user_id!)}>{s.email}</button> : s.email}</td>}
              <td>{s.document_title || <span className="muted">Untitled</span>} <span className="small muted">{s.provider === "microsoft" ? "Word" : s.provider === "google" ? "Docs" : s.provider}</span></td>
              <td><span className={`badge ${st.tone}`}>{st.text}</span></td>
              <td className="num">{pct(s.chunks_written, s.total_chunks)}</td>
              <td className="num">{num(s.word_count)}</td>
              <td title={dateTime(s.created_at)}>{ago(s.created_at)}</td>
              <td className="small">{s.attention ?? s.last_error ?? <span className="muted">—</span>}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Sessions({ onOpen }: { onOpen: (id: string) => void }) {
  const [status, setStatus] = useState("active");
  const { data, error, loading } = useLoad<{ rows: AdminSession[] }>(`admin/sessions?status=${status}`);
  return (
    <section aria-label="Sessions">
      <div className="admin-filters">
        <label><span className="sr-only">Show</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {SESSION_FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </label>
        <span className="small muted" aria-live="polite">{loading ? "Loading…" : `${data?.rows.length ?? 0} shown`}</span>
      </div>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div className="table-wrap">{data && <SessionRows rows={data.rows} onOpen={onOpen} />}</div>
      <p className="small muted mt-2">Document text is never shown here. Finished sessions are deleted after the time each person chose.</p>
    </section>
  );
}

function UserDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { data: d, error } = useLoad<AdminUserDetail>(`admin/users/${id}`);
  const back = <button type="button" className="link-btn admin-back" onClick={onBack}><Icon.chevronRight /> All users</button>;
  if (error) return <>{back}<div className="alert alert-error mt-2" role="alert">{error}</div></>;
  if (!d) return <>{back}<p className="muted" role="status">Loading…</p></>;
  const p = d.profile;
  const days = new Map(d.activity.map((a) => [a.day, a]));
  const strip = Array.from({ length: 60 }, (_, i) => {
    const day = new Date(Date.now() - (59 - i) * 86400000).toISOString().slice(0, 10);
    return { day, a: days.get(day) };
  });
  return (
    <div className="admin-user">
      {back}
      <div className="admin-user-head">
        <h2>{d.user.email ?? "(no email)"}</h2>
        {p && <PlanBadge label={p.label} interval={p.subscription_interval} />}
        {p?.eligibility_blocked && <span className="badge badge-red">Blocked by age check</span>}
      </div>
      <div className="admin-grid">
        <section className="card" aria-labelledby="u-account">
          <h3 id="u-account" className="card-title">Account</h3>
          <dl className="admin-dl">
            <dt>Signed up</dt><dd>{dateTime(d.user.created_at)} with {providerLabel(d.user.provider)}</dd>
            <dt>Email confirmed</dt><dd>{d.user.email_confirmed_at ? shortDate(d.user.email_confirmed_at) : "No"}</dd>
            <dt>Last sign-in</dt><dd>{ago(d.user.last_sign_in_at)}</dd>
            <dt>Last active</dt><dd>{ago(p?.last_seen_at)}</dd>
            <dt>Country · time zone</dt><dd>{p?.country ?? "—"} · {p?.time_zone ?? "—"}</dd>
            <dt>Marketing emails</dt><dd>{p?.marketing_opt_in ? "Opted in" : "No"}</dd>
            <dt>Account ID</dt><dd className="admin-mono">{d.user.id}</dd>
          </dl>
        </section>
        <section className="card" aria-labelledby="u-billing">
          <h3 id="u-billing" className="card-title">Plan and billing</h3>
          <dl className="admin-dl">
            <dt>Subscription</dt><dd>{p?.subscription_status ?? "None"}{p?.subscription_interval ? `, ${p.subscription_interval === "year" ? "yearly" : "monthly"}` : ""}</dd>
            {p?.subscription_period_end && <><dt>{p.subscription_cancel_at_period_end ? "Ends" : "Renews"}</dt><dd>{shortDate(p.subscription_period_end)}</dd></>}
            <dt>Trial</dt><dd>{d.trial_claimed_at ? `Started ${shortDate(d.trial_claimed_at)}` : "Not used"}</dd>
            <dt>Day Passes</dt><dd>{d.day_passes.length ? `${d.day_passes.length} bought, last ${shortDate(d.day_passes[0].activated_at)}` : "None"}</dd>
            {p?.day_pass_expires_at && <><dt>Day Pass ends</dt><dd>{dateTime(p.day_pass_expires_at)}</dd></>}
            <dt>Stripe</dt>
            <dd>{p?.stripe_customer_id
              ? <a href={`https://dashboard.stripe.com/customers/${encodeURIComponent(p.stripe_customer_id)}`} target="_blank" rel="noreferrer noopener">Open customer <Icon.external /></a>
              : "No customer yet"}</dd>
          </dl>
        </section>
        <section className="card" aria-labelledby="u-usage">
          <h3 id="u-usage" className="card-title">Usage</h3>
          <dl className="admin-dl">
            <dt>Sessions</dt><dd>{num(p?.sessions_started)} started · {num(p?.sessions_finished)} finished</dd>
            <dt>Words typed</dt><dd>{num(p?.words_written_total)} in total · {num(p?.words_used_today)} today</dd>
            <dt>First session</dt><dd>{shortDate(p?.first_session_at)}</dd>
            <dt>Connected</dt><dd>{d.connections.length ? d.connections.map((c) => `${c.provider === "microsoft" ? "Word" : c.provider === "google" ? "Google Docs" : c.provider}${c.account_email ? ` (${c.account_email})` : ""}`).join(", ") : "Nothing yet"}</dd>
          </dl>
          <div className="admin-strip" role="img" aria-label={`Active on ${d.activity.filter((a) => a.active).length} of the last 60 days`}>
            {strip.map(({ day, a }) => <span key={day} title={`${day}${a?.active ? " · active" : ""}${a?.words ? ` · ${a.words} words` : ""}`} data-on={a?.active || undefined} data-words={a?.words ? true : undefined} />)}
          </div>
          <p className="small muted">Last 60 days: dark squares are days they opened TypeWit.</p>
        </section>
      </div>
      <section className="card mt-3" aria-labelledby="u-sessions">
        <h3 id="u-sessions" className="card-title">Sessions</h3>
        <div className="table-wrap"><SessionRows rows={d.sessions} /></div>
      </section>
      <section className="card mt-3" aria-labelledby="u-notes">
        <h3 id="u-notes" className="card-title">Notifications sent</h3>
        {d.notifications.length ? (
          <ul className="admin-list">
            {d.notifications.map((n, i) => (
              <li key={i}><span>{n.title}</span><span className="small muted">{dateTime(n.created_at)}{n.email_sent_at ? " · emailed" : ""}{n.read_at ? " · read" : ""}</span></li>
            ))}
          </ul>
        ) : <p className="muted small">None yet.</p>}
      </section>
    </div>
  );
}
