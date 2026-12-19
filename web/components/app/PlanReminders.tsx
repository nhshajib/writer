"use client";

import { PressButton } from "@/components/interactions";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import { Sheet } from "@/components/app/mobile/Sheet";
import { api } from "@/lib/api";
import { type CheckoutOffer, isMinor, startCheckout } from "@/lib/billing";
import { useDashboard } from "@/lib/dashboard";
import { DAY_PASS_PRICE, PRO_PRICE, TRIAL_DAYS } from "@/lib/site";
import { when } from "@/lib/time";

const HOUR = 60 * 60 * 1000;
/** How long before a Day Pass or a Pro trial ends the reminder appears. */
const DAY_PASS_WARNING = 2 * HOUR;
const TRIAL_WARNING = 24 * HOUR;
/** How long after a plan ends the dashboard notice keeps offering a way back. */
const ENDED_NOTICE_FOR = 14 * 24 * HOUR;

function seen(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function remember(key: string) {
  try {
    localStorage.setItem(key, "1");
  } catch { /* Browser storage is optional: the reminder may show again. */ }
}

interface TrialSummary {
  subscription: { status: string; trial_end: number | null; amount: number | null; interval: string | null } | null;
}

function money(cents: number | null): string {
  return cents == null ? "" : `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
}

/**
 * A one-time pop-up shortly before paid access ends: 2 hours before a Day Pass expires (with the
 * ways to keep unlimited access), and 24 hours before a Pro trial turns into a paid plan (what will
 * be charged, and where to cancel). Each shows once per pass or trial.
 */
export function PlanEndingReminder() {
  const { profile } = useDashboard();
  const [reminder, setReminder] = useState<{ kind: "day_pass"; ends: string } | { kind: "trial"; ends: string; price: string } | null>(null);
  const [busy, setBusy] = useState<CheckoutOffer | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const expires = profile.plan === "day_pass" ? profile.day_pass_expires_at : null;
    if (expires) {
      const left = Date.parse(expires) - Date.now();
      const key = `typewit.reminder.pass.${expires}`;
      if (left <= 0 || seen(key)) return;
      const show = () => { remember(key); setReminder({ kind: "day_pass", ends: expires }); };
      if (left <= DAY_PASS_WARNING) { show(); return; }
      // Open pages remind on time too (timers past ~24 days overflow, and passes last 24 hours).
      const timer = setTimeout(show, left - DAY_PASS_WARNING);
      return () => clearTimeout(timer);
    }
    if (profile.subscription_status !== "trialing") return;
    let cancelled = false;
    api<TrialSummary>("billing/summary", { method: "POST" }).then(({ subscription }) => {
      if (cancelled || subscription?.status !== "trialing" || !subscription.trial_end) return;
      const ends = subscription.trial_end * 1000;
      const key = `typewit.reminder.trial.${subscription.trial_end}`;
      if (ends - Date.now() > TRIAL_WARNING || ends <= Date.now() || seen(key)) return;
      remember(key);
      const period = subscription.interval === "year" ? "a year" : "a month";
      setReminder({ kind: "trial", ends: new Date(ends).toISOString(), price: `${money(subscription.amount)} ${period}` });
    }).catch(() => { /* The reminder is a courtesy; Stripe also emails before the first charge. */ });
    return () => { cancelled = true; };
  }, [profile.plan, profile.day_pass_expires_at, profile.subscription_status]);

  async function buy(offer: CheckoutOffer) {
    setBusy(offer);
    setError(null);
    try {
      await startCheckout(offer, window.location.pathname);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't open checkout.");
      setBusy(null);
    }
  }

  const close = () => { setReminder(null); setBusy(null); setError(null); };

  return (
    <Sheet open={reminder !== null} onClose={close} className="upgrade-sheet"
      title={reminder?.kind === "trial" ? "Your free trial ends soon" : "Your Day Pass ends soon"}>
      {reminder?.kind === "day_pass" && (
        <div className="upgrade">
          <span className="upgrade-icon" aria-hidden="true"><Icon.clock /></span>
          <p className="upgrade-text">It ends {when(reminder.ends)}. Unfinished pass sessions pause then; your text stays. Keep unlimited words with Pro.</p>
          {isMinor(profile) ? (
            <p className="alert alert-info">Paid plans have to be bought by an adult. A parent or guardian can contact us from the <Link href="/support/">help page</Link>.</p>
          ) : (
            <div className="upgrade-actions">
              <PressButton type="button" className="btn btn-primary btn-lg btn-block" disabled={busy !== null} onClick={() => buy("year")}>
                {busy === "year" ? "Opening checkout…" : `Pro yearly · ${PRO_PRICE.year.amount}/month`}
              </PressButton>
              <button type="button" className="btn btn-secondary btn-lg btn-block" disabled={busy !== null} onClick={() => buy("month")}>
                {busy === "month" ? "Opening checkout…" : `Pro monthly · ${PRO_PRICE.month.amount}`}
              </button>
              <p className="upgrade-note-line">Eligible new subscribers get {TRIAL_DAYS} days free. You can buy another Day Pass once this one ends.</p>
            </div>
          )}
          {error && <p className="alert alert-error" role="alert">{error}</p>}
        </div>
      )}
      {reminder?.kind === "trial" && (
        <div className="upgrade">
          <span className="upgrade-icon" aria-hidden="true"><Icon.clock /></span>
          <p className="upgrade-text">Your Pro trial ends {when(reminder.ends)}. Then Pro renews at {reminder.price} until you cancel. To keep Pro, you don&apos;t need to do anything.</p>
          <div className="upgrade-actions">
            <PressButton type="button" className="btn btn-primary btn-lg btn-block" onClick={close}>Keep Pro</PressButton>
            <Link href="/app/billing/manage/" className="btn btn-secondary btn-lg btn-block" onClick={close}>Manage or cancel</Link>
          </div>
        </div>
      )}
    </Sheet>
  );
}

/**
 * On the dashboard after a Day Pass or a Pro plan has ended: the ways to get unlimited access back.
 * The close button hides it for good (for that pass or that ending).
 */
export function PlanEndedNotice() {
  const { profile } = useDashboard();
  const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState<CheckoutOffer | null>(null);
  const [error, setError] = useState<string | null>(null);

  const expired = profile.plan === "free" && profile.day_pass_expires_at && Date.parse(profile.day_pass_expires_at) <= Date.now() &&
      Date.now() - Date.parse(profile.day_pass_expires_at) < ENDED_NOTICE_FOR
    ? profile.day_pass_expires_at
    : null;
  const proEnded = profile.plan === "free" && profile.subscription_status === "canceled";
  const kind = proEnded ? "pro" : expired ? "day_pass" : null;
  const key = kind === "pro" ? "typewit.ended.pro" : `typewit.ended.pass.${expired}`;

  useEffect(() => setHidden(!kind || seen(key)), [kind, key]);

  if (!kind || hidden) return null;

  async function buy(offer: CheckoutOffer) {
    setBusy(offer);
    setError(null);
    try {
      await startCheckout(offer, "/app/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't open checkout.");
      setBusy(null);
    }
  }

  return (
    <section className="plan-ended mb-5" aria-labelledby="plan-ended-title">
      <div className="plan-ended-head">
        <h2 id="plan-ended-title">{kind === "pro" ? "Your Pro plan has ended" : "Your Day Pass has ended"}</h2>
        <button type="button" className="icon-btn" onClick={() => { remember(key); setHidden(true); }}>
          <Icon.close /><span className="sr-only">Hide this notice</span>
        </button>
      </div>
      <p>You&apos;re on Free: 250 words a day and sessions up to 60 minutes. Get unlimited words back:</p>
      {isMinor(profile) ? (
        <p className="small muted">Paid plans have to be bought by an adult. A parent or guardian can contact us from the <Link href="/support/">help page</Link>.</p>
      ) : (
        <div className="plan-ended-actions">
          <PressButton type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => buy("year")}>
            {busy === "year" ? "Opening checkout…" : `Pro yearly · ${PRO_PRICE.year.amount}/month`}
          </PressButton>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => buy("month")}>
            {busy === "month" ? "Opening checkout…" : `Pro monthly · ${PRO_PRICE.month.amount}`}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => buy("day")}>
            {busy === "day" ? "Opening checkout…" : `Day Pass · ${DAY_PASS_PRICE}`}
          </button>
        </div>
      )}
      {error && <p className="alert alert-error mt-4" role="alert">{error}</p>}
    </section>
  );
}
