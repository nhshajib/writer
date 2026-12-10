"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icons";
import { api } from "@/lib/api";
import { EVERY_PLAN, PLAN_COMPARISON } from "@/lib/plans";
import { DAY_PASS_PRICE, PRO_PRICE, TRIAL_DAYS, YEARLY_SAVING } from "@/lib/site";
import { supabase } from "@/lib/supabase";

type Interval = "year" | "month" | "day";


const FREE_TIER = ["250 words a day", "Sessions up to 60 minutes", "Natural and Steady rhythms", "Formatted paste: headings, bold, lists", "Google Docs and Microsoft Word"];
const DAY_TIER = ["Unlimited words for 24 hours", "Sessions up to 24 hours", "Writing hours and writing blocks", "Priority queue"];
const PRO_TIER = ["Sessions up to a week, 3 at once", "Drafting rhythm, typing speed and typo controls", "Start later and insert under a heading", "Import files and edit while paused", "Playback and priority support"];

const FAQ: { q: string; a: React.ReactNode }[] = [
  { q: `How does the ${TRIAL_DAYS}-day free trial work?`, a: `New Pro subscribers get every Pro feature free for ${TRIAL_DAYS} days. Stripe asks for a card, but nothing is charged until the trial ends. Cancel before then and you pay nothing; otherwise Pro continues at the monthly or yearly price you chose. One trial per person.` },
  { q: "Should I get a Day Pass or Pro?", a: `Day Pass (${DAY_PASS_PRICE} once) suits one longer document this week: unlimited words for 24 hours, and it never renews. Pro suits regular use and adds week-long sessions, three documents at once, the Drafting rhythm, typing speed, scheduled starts and file import.` },
  { q: "Is Free really free?", a: "Yes. No card and no time limit: 250 words a day (about half a page) and sessions up to 60 minutes, with formatted paste and both ready-made rhythms." },
  { q: "How do I cancel, and can I get a refund?", a: <>Open <Link href="/app/billing/">Plan &amp; usage</Link> and choose Manage billing. You keep Pro until the end of the period you&apos;ve paid for, then move to Free with your sessions and logs intact. Payments aren&apos;t refundable for partly used periods, except where the law requires; see the <Link href="/terms/">Terms</Link>.</> },
  { q: "Can I continue an existing or shared Google Doc?", a: "Yes, on every plan. Choose the document from Google Drive and TypeWit adds your text to it. If a collaborator edits where TypeWit is writing, it pauses for you instead of overwriting their work." },
  { q: "What happens when a Day Pass runs out mid-session?", a: "The session pauses and everything already entered stays in your document. Buy another pass or start Pro to resume where it stopped." },
];

function PricingContent() {
  const router = useRouter();
  // Read after load (not useSearchParams), so the whole page is in the pre-rendered HTML for search engines.
  const [canceled, setCanceled] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [billing, setBilling] = useState<"month" | "year">("year");
  const [error, setError] = useState<string | null>(null);
  const startProRef = useRef<((interval: Interval) => Promise<void>) | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setCanceled(params.get("checkout") === "canceled");
    // A guest who chose a plan signs up first and comes back here with it: carry on to checkout.
    const chosen = params.get("plan");
    supabase().auth.getSession().then(({ data }) => {
      setSignedIn(Boolean(data.session));
      if (data.session && (chosen === "day" || chosen === "month" || chosen === "year")) {
        window.history.replaceState(null, "", window.location.pathname);
        if (chosen !== "day") setBilling(chosen);
        void startProRef.current?.(chosen);
      }
    });
  }, []);

  async function startPro(interval: Interval) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // A click can arrive before the initial effect updates signedIn.
      // Resolve the persisted session before deciding this is a guest.
      const { data, error: sessionError } = await supabase().auth.getSession();
      if (sessionError) throw new Error("Couldn't check your sign-in. Please try again.");
      if (!data.session) {
        router.push(`/signup/?next=${encodeURIComponent(`/pricing/?plan=${interval}`)}`);
        setBusy(false);
        return;
      }
      setSignedIn(true);
      const { url } = await api<{ url: string }>("billing/checkout", { method: "POST", body: { interval } });
      window.location.assign(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't start checkout.");
      setBusy(false);
    }
  }

  startProRef.current = startPro;

  const tick = (t: string) => <li key={t}><Icon.check /><span>{t}</span></li>;
  const yearly = billing === "year";

  return (
    <>
      <section className="hero pricing-hero" aria-labelledby="pricing-title">
        <div className="container">
          <p className="kicker">Pricing</p>
          <h1 id="pricing-title" className="display pricing-display">Use the auto typer free. <span className="soft">Upgrade for a day, or for good.</span></h1>
          <p className="lead">Try the auto typer free for 250 words a day, no card needed. Every plan works with Google Docs and Word and keeps your formatting.</p>
          {canceled && <p className="alert alert-info pricing-note" role="status">Checkout was canceled. You haven&apos;t been charged.</p>}
        </div>
      </section>

      <section className="container pricing-grid-section" aria-label="Plans">
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        <div className="billing-choice" role="group" aria-label="Pro billing period">
          <button type="button" aria-pressed={billing === "month"} disabled={busy} onClick={() => setBilling("month")}>Monthly</button>
          <button type="button" aria-pressed={yearly} disabled={busy} onClick={() => setBilling("year")}>Yearly <span>Save 28%</span></button>
        </div>
        <div className="pricing-cards">
          <section className="plan" aria-labelledby="free-title">
            <h2 id="free-title">Free</h2>
            <p className="desc">For trying TypeWit on a short piece.</p>
            <div className="price"><strong>$0</strong><span>forever</span></div>
            <p className="price-note">No card needed</p>
            <Link href={signedIn ? "/app/new/" : "/signup/"} className="btn btn-secondary btn-block">{signedIn ? "Start a session" : "Start free"}</Link>
            <ul className="ticks">{FREE_TIER.map(tick)}</ul>
          </section>
          <section className="plan" aria-labelledby="day-pass-title">
            <h2 id="day-pass-title">Day Pass</h2>
            <p className="desc">For one longer document, no subscription.</p>
            <div className="price"><strong>{DAY_PASS_PRICE}</strong><span>once</span></div>
            <p className="price-note">24 hours of access · no renewal</p>
            <button type="button" className="btn btn-secondary btn-block" onClick={() => startPro("day")} disabled={busy}>{busy ? "Opening checkout…" : "Get Day Pass"}</button>
            <p className="ticks-lead">Everything in Free, plus:</p>
            <ul className="ticks">{DAY_TIER.map(tick)}</ul>
          </section>
          <section className="plan featured" aria-labelledby="pro-title">
            <div className="plan-top"><h2 id="pro-title">Pro</h2><span className="badge badge-blue">{TRIAL_DAYS} days free</span></div>
            <p className="desc">For writing every week, with full control.</p>
            <div className="price"><strong>{yearly ? PRO_PRICE.year.amount : PRO_PRICE.month.amount}</strong><span>/ month</span></div>
            <p className="price-note">{yearly ? <><span className="save">{PRO_PRICE.year.total} billed yearly</span> · {YEARLY_SAVING}</> : "Billed monthly"}</p>
            <button type="button" className="btn btn-primary btn-block" onClick={() => startPro(billing)} disabled={busy}>{busy ? "Opening checkout…" : `Try Pro free for ${TRIAL_DAYS} days`}</button>
            <p className="plan-terms">Then {yearly ? `${PRO_PRICE.year.total}/year` : `${PRO_PRICE.month.amount}/month`}. Cancel any time.</p>
            <p className="ticks-lead">Everything in Day Pass, plus:</p>
            <ul className="ticks">{PRO_TIER.map(tick)}</ul>
          </section>
        </div>

        <ul className="pricing-trust" aria-label="Secure payment">
          <li><Icon.lock /><span><strong>Secure checkout by Stripe</strong> Encrypted payment page</span></li>
          <li><Icon.card /><span><strong>Card details stay with Stripe</strong> TypeWit never sees or stores them</span></li>
          <li><Icon.shield /><span><strong>Cancel any time</strong> From Plan &amp; usage, in two clicks</span></li>
        </ul>
        <p className="hint pricing-disclosure">Pro renews automatically until canceled. The {TRIAL_DAYS}-day trial is for eligible new subscribers and needs a card; cancel before it ends and you won&apos;t be charged. Prices in US dollars; taxes may apply. Already subscribed? Manage your plan in <Link href="/app/billing/">Plan &amp; usage</Link>.</p>
      </section>

      <section className="section pricing-fit" aria-labelledby="fit-title">
        <div className="container">
          <h2 id="fit-title" className="section-title">Which auto typer plan fits you?</h2>
          <ul className="fit-grid">
            <li><h3>Trying it out</h3><p>Paste a paragraph and watch it type into your doc.</p><strong>Free</strong></li>
            <li><h3>One essay or report</h3><p>Unlimited words for a day, then it simply ends.</p><strong>Day Pass · {DAY_PASS_PRICE}</strong></li>
            <li><h3>Writing every week</h3><p>Long sessions, scheduling and every control.</p><strong>Pro · from {PRO_PRICE.year.amount}/month</strong></li>
          </ul>
        </div>
      </section>

      <section className="section pricing-compare" aria-labelledby="compare-title">
        <div className="container">
          <h2 id="compare-title" className="section-title">Compare plans</h2>
          <div className="every-plan">
            <p id="compare-note"><strong>Included on every plan</strong></p>
            <ul>{EVERY_PLAN.map(f => <li key={f}><Icon.check />{f}</li>)}</ul>
          </div>
          <div className="compare-wrap pricing-comparison">
            <table className="compare" aria-labelledby="compare-title" aria-describedby="compare-note">
              <thead><tr><th scope="col">Feature</th><th scope="col">Free</th><th scope="col">Day Pass</th><th scope="col">Pro</th></tr></thead>
              {PLAN_COMPARISON.map(g => (
                <tbody key={g.group}>
                  <tr className="compare-group"><th scope="colgroup" colSpan={4}>{g.group}</th></tr>
                  {g.rows.map(row => <tr key={row.feature}><th scope="row">{row.feature}</th><td data-label="Free">{row.free}</td><td data-label="Day Pass">{row.day}</td><td data-label="Pro"><strong>{row.pro}</strong></td></tr>)}
                </tbody>
              ))}
            </table>
          </div>
        </div>
      </section>

      <section id="faq" className="section" aria-labelledby="faq-title">
        <div className="container narrow">
          <h2 id="faq-title" className="section-title">Pricing questions</h2>
          <div className="faq">
            {FAQ.map((item) => <details key={item.q}><summary>{item.q}</summary><p>{item.a}</p></details>)}
          </div>
          <p className="hint pricing-responsible">For authorized use only. <Link href="/responsible-use/">Read the Responsible Use Agreement</Link>.</p>
        </div>
      </section>
    </>
  );
}

export default function PricingPage() {
  return <PricingContent />;
}
