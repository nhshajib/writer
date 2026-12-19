"use client";

import { PressButton } from "@/components/interactions";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import { isMinor } from "@/lib/billing";
import { useDashboard } from "@/lib/dashboard";
import { loadMarketingConsent, saveMarketingConsent } from "@/lib/marketing";

const ASKED_KEY = "typewit.offersAsked";

/**
 * Asks an adult who hasn't chosen yet whether they'd like tips and offers by email. Shown once:
 * either answer (or closing it) hides it for good on this device. Never shown to under-18s.
 */
export function OffersPrompt() {
  const { profile } = useDashboard();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const adult = Boolean(profile.age_confirmed_at) && profile.birth_year != null && profile.birth_month != null &&
    !isMinor(profile);

  useEffect(() => {
    if (!adult) return;
    try {
      if (localStorage.getItem(ASKED_KEY)) return;
    } catch {
      return; // Without storage it would ask on every visit.
    }
    let cancelled = false;
    // null: the choice can't be read (not available yet), so don't ask.
    loadMarketingConsent().then((on) => { if (!cancelled && on === false) setShow(true); }).catch(() => {});
    return () => { cancelled = true; };
  }, [adult]);

  function remember() {
    try {
      localStorage.setItem(ASKED_KEY, "1");
    } catch { /* ignore */ }
  }

  async function answer(optIn: boolean) {
    if (!optIn) {
      remember();
      setShow(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveMarketingConsent(true);
      remember();
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your choice. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!show) return null;
  if (saved) {
    return (
      <p className="alert alert-success mb-5" role="status">
        <span>Thanks! We&apos;ll email you occasional tips and offers. Turn them off any time in Settings.</span>
      </p>
    );
  }
  return (
    <section className="offers-prompt mb-5" aria-labelledby="offers-prompt-title">
      <div className="plan-ended-head">
        <h2 id="offers-prompt-title">Get tips and offers by email?</h2>
        <button type="button" className="icon-btn" onClick={() => answer(false)}>
          <Icon.close /><span className="sr-only">Close</span>
        </button>
      </div>
      <p>Occasional emails with writing tips, plan reminders and offers. No spam; unsubscribe in one click.</p>
      <div className="plan-ended-actions">
        <PressButton type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => answer(true)}>
          {busy ? "Saving…" : "Yes, email me"}
        </PressButton>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => answer(false)}>No thanks</button>
      </div>
      {error && <p className="alert alert-error mt-4" role="alert">{error}</p>}
    </section>
  );
}
