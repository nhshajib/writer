"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/Icons";
import { useToast } from "@/components/Toast";
import { api, ApiError } from "@/lib/api";
import { useDashboard } from "@/lib/dashboard";
import type { Drip } from "@/lib/types";

/**
 * Finished sessions are deleted 15 days after they finish. Three days before, the owner is warned
 * here and in Updates, and can copy the text or keep the session once for 30 more days.
 */
const DAY = 86_400_000;
export const WARN_DAYS = 3;
export const EXTEND_DAYS = 30;

const FINISHED = new Set<Drip["status"]>(["completed", "canceled", "failed"]);

export function daysLeft(drip: Drip, now: number): number | null {
  if (!drip.delete_after || !FINISHED.has(drip.status)) return null;
  return Math.max(0, Math.ceil((Date.parse(drip.delete_after) - now) / DAY));
}

/** Finished sessions due to be deleted within the warning window, soonest first. */
export function deletingSoon(drips: Drip[], now: number): Drip[] {
  return drips
    .filter((d) => { const left = daysLeft(d, now); return left !== null && left <= WARN_DAYS; })
    .sort((a, b) => Date.parse(a.delete_after!) - Date.parse(b.delete_after!));
}

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

function inDays(n: number) {
  return n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
}

/** Keeps the session 30 more days (once), then refreshes the dashboard. */
export function KeepButton({ drip, className = "btn btn-secondary btn-sm", onKept }: { drip: Drip; className?: string; onKept?: () => unknown }) {
  const { refresh } = useDashboard();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (drip.keep_extended_at) return null;
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={async () => {
          setBusy(true); setError(null);
          try {
            const { delete_after } = await api<{ delete_after: string }>(`drips/${drip.id}/keep`, { method: "POST" });
            toast(`Kept until ${longDate(delete_after)}.`);
            await Promise.all([refresh(), onKept?.()]);
          } catch (e) {
            setError(e instanceof ApiError ? e.message : "This session could not be kept. Try again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <Icon.clock />{busy ? "Keeping…" : `Keep ${EXTEND_DAYS} more days`}
      </button>
      {error && <p className="error-text" role="alert">{error}</p>}
    </>
  );
}

/** Copies the session's full text (entered and not yet entered) to the clipboard. */
export function CopyTextButton({ text, className = "btn btn-secondary btn-sm" }: { text: string; className?: string }) {
  const toast = useToast();
  if (!text) return null;
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          toast("Text copied.");
        } catch {
          toast("Your browser blocked copying. Select the text below and copy it instead.");
        }
      }}
    >
      <Icon.doc />Copy text
    </button>
  );
}

/** Home: the sessions that will be deleted within three days. */
export function DeletingSoonCard({ drips, now }: { drips: Drip[]; now: number }) {
  const soon = deletingSoon(drips, now);
  if (soon.length === 0) return null;
  return (
    <section className="card mb-6 retention-card" aria-labelledby="deleting-title">
      <h2 id="deleting-title" className="section-title"><Icon.alert />Deleting soon</h2>
      <p className="hint">Finished sessions and their saved text are deleted 15 days after they finish. Copy the text, or keep a session for {EXTEND_DAYS} more days.</p>
      <ul className="retention-list">
        {soon.map((d) => (
          <li key={d.id}>
            <div className="retention-what">
              <Link href={`/app/session?id=${d.id}`}>{d.document_title || "Untitled document"}</Link>
              <span className="hint">Deleted {inDays(daysLeft(d, now)!)} · {longDate(d.delete_after!)}{d.keep_extended_at ? " · already kept once" : ""}</span>
            </div>
            <div className="retention-actions">
              <Link className="btn btn-ghost btn-sm" href={`/app/session?id=${d.id}`}>Open to copy</Link>
              <KeepButton drip={d} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Session page: when this finished session will be deleted, with Copy and Keep. */
export function RetentionNotice({ drip, now, text, onKept }: { drip: Drip; now: number; text: string; onKept?: () => unknown }) {
  const left = daysLeft(drip, now);
  if (left === null) return null;
  const soon = left <= WARN_DAYS;
  return (
    <div className={`retention-notice${soon ? " is-soon" : ""}`} role={soon ? "alert" : undefined}>
      <p>
        {soon ? <Icon.alert /> : <Icon.clock />}
        <span>
          {soon ? <strong>This session will be deleted {inDays(left)}.</strong> : <>Saved until {longDate(drip.delete_after!)}.</>}{" "}
          {soon && <>It and its saved text go on {longDate(drip.delete_after!)}. </>}
          {drip.keep_extended_at
            ? "It has already been kept once, so copy anything you need."
            : `Finished sessions are deleted 15 days after they finish${soon ? "" : `; you can keep this one for ${EXTEND_DAYS} more days`}.`}
        </span>
      </p>
      <div className="retention-actions">
        <CopyTextButton text={text} />
        <KeepButton drip={drip} onKept={onKept} />
      </div>
    </div>
  );
}
