"use client";

import { PressButton } from "@/components/interactions";
import Link from "next/link";
import { useEffect, useState } from "react";

type State = "ready" | "busy" | "done" | "invalid" | "error";

/**
 * Where the unsubscribe link in a marketing email lands. No sign-in needed: the link is signed.
 * A button (not an automatic request) so link scanners in mail systems can't unsubscribe anyone.
 */
export default function UnsubscribePage() {
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<State>("ready");

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("t");
    setToken(t);
    if (!t) setState("invalid");
  }, []);

  async function unsubscribe() {
    if (!token) return;
    setState("busy");
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/marketing/unsubscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "" },
        body: JSON.stringify({ t: token }),
      });
      setState(res.ok ? "done" : res.status === 400 ? "invalid" : "error");
    } catch {
      setState("error");
    }
  }

  return (
    <section className="container unsubscribe" aria-labelledby="unsubscribe-title">
      <h1 id="unsubscribe-title">{state === "done" ? "You're unsubscribed" : "Unsubscribe from offers"}</h1>
      {state === "done" ? (
        <p role="status">We won&apos;t send you tips or offers by email. Emails about your own sessions and payments still arrive, and you can change both in <Link href="/app/settings/">Settings</Link>.</p>
      ) : state === "invalid" ? (
        <p className="alert alert-error" role="alert">This unsubscribe link isn&apos;t complete. Use the link from the email again, or turn offers off in <Link href="/app/settings/">Settings</Link>.</p>
      ) : (
        <>
          <p>Stop TypeWit&apos;s tips and offers emails. Emails about your own sessions and payments aren&apos;t affected.</p>
          <PressButton type="button" className="btn btn-primary" onClick={unsubscribe} disabled={state === "busy"}>
            {state === "busy" ? "Unsubscribing…" : "Unsubscribe"}
          </PressButton>
          {state === "error" && <p className="alert alert-error mt-4" role="alert">That didn&apos;t work. Check your connection and try again, or email support.</p>}
        </>
      )}
    </section>
  );
}
