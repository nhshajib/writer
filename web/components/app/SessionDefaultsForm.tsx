"use client";
import { SentenceStepHint } from "./SentenceStepHint";
import { DEFAULT_INSERTION_UNIT } from "../../../supabase/functions/_shared/chunker.ts";
import { WritingBlockControls } from "./WritingBlockControls";
import type { WritingBlocks } from "../../../supabase/functions/_shared/writingBlocks";

import { type FormEvent, useState } from "react";
import { useToast } from "@/components/Toast";
import { type SessionDefaults, PLAN_LIMITS, useDashboard } from "@/lib/dashboard";
import { DURATIONS } from "@/lib/durations";
import { canUse, PLAN_NAME, planForMinutes } from "@/lib/plans";
import { supabase } from "@/lib/supabase";
import { type InsertionUnit, UNIT_LABEL } from "@/lib/types";

const UNITS: InsertionUnit[] = ["sentence", "word", "paragraph"];

/** Saves `defaults` on the account. Returns an error message, or null. */
export async function saveSessionDefaults(defaults: SessionDefaults): Promise<string | null> {
  const { error } = await supabase().rpc("set_session_defaults", { defaults });
  return error ? error.message : null;
}

/** Settings › Session defaults: what New session starts from, on any device. */
export function SessionDefaultsForm() {
  const { profile, setProfile } = useDashboard();
  const toast = useToast();
  const saved = profile.session_defaults ?? {};
  const [rhythm, setRhythm] = useState<"natural" | "steady" | "drafting">(saved.rhythm === "steady" || saved.rhythm === "drafting" ? saved.rhythm : "natural");
  const [minutes, setMinutes] = useState(String(saved.minutes ?? ""));
  const [grouping, setGrouping] = useState(saved.word_grouping ?? "random");
  const [unit, setUnit] = useState<InsertionUnit>(saved.unit && UNITS.includes(saved.unit) ? saved.unit : DEFAULT_INSERTION_UNIT);
  const [blocks, setBlocks] = useState<WritingBlocks | null>(canUse(profile.plan, "writingBlocks") ? saved.writing_blocks ?? null : null);
  const [target, setTarget] = useState<"new" | "ask">(saved.target === "ask" ? "ask" : "new");
  const [mistakes, setMistakes] = useState<"few" | "more">(saved.mistakes === "more" ? "more" : "few");
  const canHours = canUse(profile.plan, "writingHours");
  const [hoursOn, setHoursOn] = useState(Boolean(canHours && saved.work_window));
  const [hoursStart, setHoursStart] = useState(saved.work_window?.start ?? "09:00");
  const [hoursEnd, setHoursEnd] = useState(saved.work_window?.end ?? "17:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const maxMinutes = PLAN_LIMITS[profile.plan].maxMinutes;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (hoursOn && hoursStart === hoursEnd) return setError("Writing hours need different start and end times.");
    const next: SessionDefaults = {
      rhythm,
      word_grouping: grouping,
      unit,
      target,
      ...(rhythm === "drafting" ? { mistakes } : {}),
      ...(hoursOn && canHours ? { work_window: { start: hoursStart, end: hoursEnd } } : {}),
      ...(blocks ? { writing_blocks: blocks } : {}),
      ...(minutes ? { minutes: Number(minutes) } : {}),
    };
    setBusy(true);
    setError(null);
    const problem = await saveSessionDefaults(next);
    setBusy(false);
    if (problem) return setError(`Couldn't save your defaults: ${problem}`);
    setProfile({ session_defaults: next });
    toast("Saved. New sessions start from these settings.");
  }

  return (
    <form className="stack" onSubmit={save} aria-label="Session defaults" style={{ maxWidth: 480 }}>
      <div className="field">
        <label className="label" htmlFor="default-target">Document</label>
        <select id="default-target" value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
          <option value="new">A new Google Doc each time</option>
          <option value="ask">Ask me each time</option>
        </select>
      </div>
      <div className="field">
        <label className="label" htmlFor="default-rhythm">Style</label>
        <select id="default-rhythm" value={rhythm} onChange={(e) => setRhythm(e.target.value as typeof rhythm)}>
          <option value="natural">Natural (recommended)</option>
          <option value="steady">Steady</option>
          <option value="drafting" disabled={!canUse(profile.plan, "drafting")}>Drafting{canUse(profile.plan, "drafting") ? "" : " (Pro)"}</option>
        </select>
      </div>
      {rhythm === "drafting" && (
        <div className="field">
          <label className="label" htmlFor="default-mistakes">Mistakes to fix while drafting</label>
          <select id="default-mistakes" value={mistakes} onChange={(e) => setMistakes(e.target.value as typeof mistakes)}>
            <option value="few">A few</option>
            <option value="more">More</option>
          </select>
        </div>
      )}
      <div className="field">
        <label className="label" htmlFor="default-minutes">{blocks ? "Writing time" : "Finish within"}</label>
        <select id="default-minutes" value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-describedby="default-minutes-hint">
          <option value="">Suggest one for my text</option>
          {DURATIONS.map((d) => (
            <option key={d.minutes} value={d.minutes} disabled={d.minutes > maxMinutes}>
              {d.label}{d.minutes > maxMinutes ? ` (${PLAN_NAME[planForMinutes(d.minutes)]})` : ""}
            </option>
          ))}
        </select>
        <span id="default-minutes-hint" className="hint">Starting values only. The full schedule, including long breaks, must fit your plan when you start.</span>
      </div>
      <div className="field">
        <label className="label" htmlFor="default-unit">Adds text by</label>
        <select id="default-unit" value={unit} onChange={(e) => setUnit(e.target.value as InsertionUnit)}>
          {UNITS.map((u) => <option key={u} value={u}>{u === "word" ? "Words" : UNIT_LABEL[u].title}</option>)}
        </select>
      </div>
      {unit === "sentence" && <SentenceStepHint />}
      {unit === "word" && <fieldset className="field">
        <legend className="label">How words arrive</legend>
        <label className="check"><input type="radio" name="default-grouping" checked={grouping === "random"} onChange={() => setGrouping("random")} />Random groups of 1–5 words</label>
        <label className="check"><input type="radio" name="default-grouping" checked={grouping === "single"} onChange={() => setGrouping("single")} />One word at a time</label>
      </fieldset>}
      <fieldset className="field">
        <legend className="label">Writing hours</legend>
        <label className="check">
          <input type="checkbox" checked={hoursOn} disabled={!canHours} onChange={(e) => setHoursOn(e.target.checked)} />
          Only write between set hours{canHours ? "" : " (Day Pass or Pro)"}
        </label>
        {hoursOn && canHours && (
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            <label className="field" style={{ flex: "1 1 120px" }}><span className="label">From</span><input type="time" value={hoursStart} onChange={(e) => setHoursStart(e.target.value)} required /></label>
            <label className="field" style={{ flex: "1 1 120px" }}><span className="label">Until</span><input type="time" value={hoursEnd} onChange={(e) => setHoursEnd(e.target.value)} required /></label>
          </div>
        )}
        <span className="hint">Uses your time zone from Profile. Nothing is written outside these hours.</span>
      </fieldset>
      <WritingBlockControls value={blocks} onChange={setBlocks} plan={profile.plan} expiresAt={profile.day_pass_expires_at} />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      <div><button type="submit" className="btn btn-secondary" disabled={busy}>{busy ? "Saving…" : "Save defaults"}</button></div>

    </form>
  );
}
