import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1.0.13";
import { checkCreateLimits, effectivePlan, PLAN_LIMITS } from "../functions/_shared/limits.ts";
import { readWorkWindow, windowSchedule, writingClock } from "../functions/_shared/workWindow.ts";
import { compileDrafting, DEFAULT_DRAFTING, executionText } from "../functions/_shared/drafting.ts";
import { planSession } from "../functions/_shared/plan.ts";
import { Clock, FakeDoc, FakeStore, makeSession, T0 } from "./fakes.ts";
import { runSession } from "../functions/_shared/session.ts";

Deno.test("pass entitlements expire exactly and never override a Pro subscription", () => {
  const expiry = new Date(T0 + 1000).toISOString();
  assertEquals(effectivePlan({ plan: "free", day_pass_expires_at: expiry }, T0), "day_pass");
  assertEquals(effectivePlan({ plan: "free", day_pass_expires_at: expiry }, T0 + 1000), "free");
  assertEquals(effectivePlan({ plan: "pro", day_pass_expires_at: expiry }, T0 + 2000), "pro");
  assertEquals(effectivePlan({ day_pass_expires_at: "invalid" }, T0), "free");
  assertEquals(PLAN_LIMITS.day_pass.maxActiveDrips, 1);
  const free = { plan: "free" as const, words: 250, textLength: 1000, durationSeconds: 3600, activeDrips: 0 };
  assertEquals(checkCreateLimits(free), null);
  assert(checkCreateLimits({ ...free, words: 251 }));
  assert(checkCreateLimits({ ...free, durationSeconds: 3601 }));
  assertEquals(checkCreateLimits({ ...free, plan: "day_pass", words: 10000, durationSeconds: 86400 }), null);
  assert(checkCreateLimits({ ...free, plan: "day_pass", durationSeconds: 86401 }));
  assert(checkCreateLimits({ ...free, plan: "day_pass", activeDrips: 1 }));
});

Deno.test("work hours reject invalid values and support daily, overnight and selected days", () => {
  for (
    const value of [
      [],
      1,
      { start: "09:00", end: "09:00", time_zone: "UTC" },
      { start: "25:00", end: "17:00", time_zone: "UTC" },
      { start: "09:00", end: "17:00", time_zone: "no-such-zone" },
      { start: "09:00", end: "17:00", time_zone: "UTC", days: [] },
    ]
  ) assertThrows(() => readWorkWindow(value));
  assertEquals(readWorkWindow(null), null);
  const daily = writingClock(readWorkWindow({ start: "09:00", end: "17:00", time_zone: "UTC" })!);
  assertEquals(daily(T0), T0);
  assertEquals(daily(Date.parse("2026-10-19T17:00:00Z")), T0 + 86400000);
  const overnight = writingClock(readWorkWindow({ start: "22:00", end: "02:00", time_zone: "UTC", days: [1] })!);
  const tuesday = Date.parse("2026-10-20T01:59:59Z");
  assertEquals(overnight(tuesday), tuesday);
  assertEquals(overnight(Date.parse("2026-10-20T02:00:00Z")), Date.parse("2026-10-26T22:00:00Z"));
});

Deno.test("work hours follow skipped and repeated DST wall-clock minutes", () => {
  const spring = writingClock({ start: "02:30", end: "04:00", time_zone: "America/New_York" });
  assertEquals(spring(Date.parse("2026-03-08T06:59:00Z")), Date.parse("2026-03-08T07:00:00Z"));
  const fall = writingClock({ start: "01:15", end: "01:45", time_zone: "America/New_York" });
  assertEquals(fall(Date.parse("2026-11-01T05:50:00Z")), Date.parse("2026-11-01T06:15:00Z"));
  const offsets = windowSchedule([0, 1000, 3000], Date.parse("2026-10-19T16:59:58Z"), {
    start: "09:00",
    end: "17:00",
    time_zone: "UTC",
  });
  assertEquals(offsets, [0, 1000, 57602000]);
});

Deno.test("final revision pass is opt-in, bounded to submitted text and restores Unicode exactly", () => {
  for (const text of ["Final word.", "বাংলা 👩🏽‍💻", "a\n\n", "café.", "1", "Last 😀", "Z!"]) {
    const script = compileDrafting([text], {
      ...DEFAULT_DRAFTING,
      typo_rate_pct: 0,
      false_start_rate_pct: 0,
      revision_sweep: true,
    }, 1);
    assertEquals(executionText(script.chunks, script.chunk_deletions, 0, script.chunks.length), text);
    assertEquals(
      executionText(script.chunks, script.chunk_deletions, 0, script.chunks.length, "Existing notes. "),
      "Existing notes. " + text,
    );
    assert(script.chunk_deletions.some((n) => n > 0));
    assertEquals(script.source_unit_ends.at(-1), script.chunks.length);
  }
  const base = { text: "Approved text.", unit: "word" as const, seed: 1, durationSeconds: 60, revisionSweep: true };
  assert(planSession({ ...base, plan: "pro" }).ok);
  assert(!planSession({ ...base, plan: "free" }).ok);
  assert(!planSession({ ...base, plan: "day_pass" }).ok);
  assert(!planSession({ ...base, plan: "pro", mode: "as_soon_as_possible" }).ok);
});

Deno.test("work-window plans preserve order and refuse elapsed durations over plan limits", () => {
  const base = {
    text: "First. Second.",
    unit: "sentence" as const,
    seed: 1,
    durationSeconds: 60,
    workWindow: { start: "10:00", end: "17:00", time_zone: "UTC" },
    startsAt: T0,
  };
  const plan = planSession({ ...base, plan: "day_pass" });
  assert(plan.ok);
  assert(plan.schedule[0] >= 3600000);
  assert(plan.schedule[1] > plan.schedule[0]);
  assert(!planSession({ ...base, plan: "free" }).ok);
  assert(
    !planSession({
      ...base,
      plan: "day_pass",
      workWindow: { start: "08:00", end: "08:01", time_zone: "UTC", days: [7] },
    }).ok,
  );
});

Deno.test("expired passes pause before provider access and preserve pending recovery", async () => {
  const clock = new Clock();
  const row = makeSession("First. Second.", { clock, minutes: 1 });
  Object.assign(row, {
    status: "running",
    lease_id: "fixture-lease",
    access_expires_at: new Date(T0).toISOString(),
    pending_index: 0,
    pending_revision: "r1",
    pending_doc_length: 1,
  });
  const doc = new FakeDoc(clock);
  const store = new FakeStore(row, clock);
  assertEquals(
    await runSession(row, "fixture-lease", {
      provider: doc,
      store,
      now: () => clock.now,
      sleep: clock.sleep,
      deadline: T0 + 100000,
    }),
    "paused",
  );
  assertEquals(row.attention, "access_expired");
  assertEquals(row.pending_index, 0);
  assertEquals(doc.reads, 0);
  assertEquals(doc.writes.length, 0);
});

Deno.test("closed writing hours release lease without touching a document", async () => {
  const clock = new Clock();
  const row = makeSession("First. Second.", { clock, minutes: 1 });
  Object.assign(row, {
    status: "running",
    lease_id: "fixture-lease",
    work_window: { start: "10:00", end: "17:00", time_zone: "UTC" },
  });
  const doc = new FakeDoc(clock);
  const store = new FakeStore(row, clock);
  assertEquals(
    await runSession(row, "fixture-lease", {
      provider: doc,
      store,
      now: () => clock.now,
      sleep: clock.sleep,
      deadline: T0 + 100000,
    }),
    "waiting",
  );
  assertEquals(row.next_run_at, new Date(T0 + 3600000).toISOString());
  assertEquals(row.lease_id, null);
  assertEquals(doc.reads, 0);
});

Deno.test("revision pass preserves every unit's recovery boundary and formatted correction spans", () => {
  for (const source of [["A", "."], ["First ", "last."], ["👩🏽‍💻", "!"], ["Line\n", "Z"]]) {
    const script = compileDrafting(source, {
      ...DEFAULT_DRAFTING,
      typo_rate_pct: 0,
      false_start_rate_pct: 0,
      revision_sweep: true,
    }, 1);
    let from = 0;
    script.source_unit_ends.forEach((to, i) => {
      assertEquals(executionText(script.chunks, script.chunk_deletions, from, to), source[i]);
      from = to;
    });
  }
  const plan = planSession({
    text: "**Bold final.**",
    format: "markdown",
    plan: "pro",
    unit: "word",
    durationSeconds: 60,
    revisionSweep: true,
    seed: 1,
  });
  assert(plan.ok);
  assertEquals(executionText(plan.units, plan.chunk_deletions, 0, plan.units.length), "Bold final.");
  assert(plan.chunk_formats?.at(-1)?.spans.some((s) => s.bold));
});

Deno.test("renewal during an expired worker claim is observed before pausing", async () => {
  const clock = new Clock();
  const row = makeSession("Approved text.", { clock, minutes: 1 });
  Object.assign(row, { status: "running", lease_id: "fixture-lease", access_expires_at: new Date(T0).toISOString() });
  const store = new FakeStore(row, clock);
  const control = store.control.bind(store);
  store.control = async () => ({ ...await control(), access_expires_at: null });
  const doc = new FakeDoc(clock);
  const outcome = await runSession(row, "fixture-lease", {
    provider: doc,
    store,
    now: () => clock.now,
    sleep: clock.sleep,
    deadline: T0 + 100000,
  });
  assert(outcome !== "paused");
  assertEquals(row.attention, null);
});

Deno.test("a pass that expires during a document read cannot start another write", async () => {
  const clock = new Clock();
  const row = makeSession("Approved text.", { clock, minutes: 1 });
  Object.assign(row, {
    status: "running",
    lease_id: "fixture-lease",
    access_expires_at: new Date(T0 + 5000).toISOString(),
    preflight_at: new Date(T0).toISOString(),
    schedule: [1000],
    document_baseline_length: 0,
  });
  const store = new FakeStore(row, clock), doc = new FakeDoc(clock);
  doc.latencyMs = 10000;
  assertEquals(
    await runSession(row, "fixture-lease", {
      provider: doc,
      store,
      now: () => clock.now,
      sleep: clock.sleep,
      deadline: T0 + 100000,
    }),
    "paused",
  );
  assertEquals(doc.writes.length, 0);
  assertEquals(row.attention, "access_expired");
});

Deno.test("worker completes the final revision pass exactly after a lost conditional-write response", async () => {
  const { runWorker } = await import("./fakes.ts");
  const { ProviderError } = await import("../functions/_shared/providers/types.ts");
  const clock = new Clock();
  const text = "Approved final.";
  const plan = planSession({ text, plan: "pro", unit: "word", durationSeconds: 60, revisionSweep: true, seed: 1 });
  assert(plan.ok);
  const row = makeSession(text, { clock, minutes: 1 });
  Object.assign(row, {
    chunks: plan.units,
    chunk_deletions: plan.chunk_deletions,
    action_kinds: plan.action_kinds,
    source_chunks: plan.source_chunks,
    source_unit_ends: plan.source_unit_ends,
    total_chunks: plan.units.length,
    schedule: plan.schedule,
  });
  class CorrectingDoc extends FakeDoc {
    lost = false;
    replaceTail(_id: string, remove: number, value: string, revision: string) {
      if (revision !== `r${this.revision}`) throw new ProviderError("conflict", "fixture revision conflict");
      assert(remove <= this.content.length);
      this.content = this.content.slice(0, this.content.length - remove) + value;
      this.revision++;
      if (!this.lost) {
        this.lost = true;
        throw new ProviderError("transient", "fixture applied response lost");
      }
      return Promise.resolve({ revisionId: `r${this.revision}` });
    }
  }
  const doc = new CorrectingDoc(clock, "Existing collaborator notes.\n");
  const store = new FakeStore(row, clock);
  await runWorker(store, doc, clock, T0 + 240000);
  assertEquals(row.status, "completed");
  assertEquals(doc.content, "Existing collaborator notes.\n" + text);
  assert(doc.lost);
});

Deno.test("narrow writing windows stop projecting as soon as the plan's elapsed limit is exceeded", () => {
  const original = Intl.DateTimeFormat.prototype.formatToParts;
  let minutes = 0;
  Intl.DateTimeFormat.prototype.formatToParts = function (...args) {
    minutes++;
    return original.apply(this, args);
  };
  try {
    const plan = planSession({
      text: "Approved sentence. ".repeat(100),
      plan: "day_pass",
      unit: "sentence",
      seed: 1,
      durationSeconds: 86400,
      startsAt: Date.parse("2026-10-19T00:00:00Z"),
      workWindow: { start: "00:00", end: "00:01", time_zone: "UTC" },
    });
    assert(!plan.ok);
    assert(plan.problems.some((p) => p.code === "duration_over_plan"));
    assert(minutes <= 1500, `Projection evaluated ${minutes} minutes past the one-day budget`);
  } finally {
    Intl.DateTimeFormat.prototype.formatToParts = original;
  }
});

Deno.test("writing hours: stored schedule has no baked waits and a late unit is not pushed twice", async () => {
  const window = { start: "10:00", end: "17:00", time_zone: "UTC" };
  const plan = planSession({
    text: "First. Second. Third.",
    unit: "sentence",
    seed: 1,
    durationSeconds: 120,
    workWindow: window,
    startsAt: T0,
    plan: "day_pass",
  });
  assert(plan.ok);
  assert(plan.run_schedule);
  // The preview schedule waits for 10:00; the stored one does not.
  assert(plan.schedule[0] >= 3600000);
  assert(plan.run_schedule[0] < 3600000);
  assert(plan.run_schedule.at(-1)! <= 120000);

  // Simulation: units due at 16:59, 17:05 and 17:06; unit 0 runs late at 17:01.
  const clock = new Clock();
  const row = makeSession("First. Second. Third.", { clock, minutes: 1 });
  const start = T0 + 7 * 3600000 + 59 * 60000; // 16:59
  clock.now = start + 120000; // 17:01
  Object.assign(row, {
    status: "running",
    lease_id: "fixture-lease",
    work_window: window,
    session_started_at: new Date(start).toISOString(),
    schedule: [0, 6 * 60000, 7 * 60000],
  });
  const doc = new FakeDoc(clock);
  const store = new FakeStore(row, clock);
  await runSession(row, "fixture-lease", {
    provider: doc,
    store,
    now: () => clock.now,
    sleep: clock.sleep,
    deadline: clock.now + 50000,
  });
  // Next unit waits until 10:00 the next day, not a day later.
  const nextDay10 = T0 + 25 * 3600000;
  assert(row.next_run_at);
  const next = Date.parse(row.next_run_at);
  assert(next >= nextDay10 && next < nextDay10 + 3600000, row.next_run_at);
});

Deno.test("sentence pauses never split a paragraph or word piece into extra writes", () => {
  const cfg = { ...DEFAULT_DRAFTING, sentence_pause_seconds: 2, sentence_pause_variation_pct: 0 };
  const paragraph = ["One. Two. Three.\n", "Four. Five."];
  const script = compileDrafting(paragraph, cfg, 3);
  assertEquals(script.chunks, paragraph);
  assertEquals(script.sentence_pauses_ms, [2000, 0]);
  const words = ["One. ", "Two ", "three."];
  const byWord = compileDrafting(words, cfg, 3);
  assertEquals(byWord.chunks, words);
  assertEquals(byWord.sentence_pauses_ms, [2000, 0, 0]);
});

Deno.test("free word limit counts words already used today, and cancel refunds only today's unwritten words", async () => {
  const { unwrittenWordsToday } = await import("../functions/_shared/limits.ts");
  const base = { text: "One two three four five.", unit: "sentence" as const, seed: 1, durationSeconds: 600 };
  assert(planSession({ ...base, plan: "free", wordsUsedToday: 245 }).ok);
  const over = planSession({ ...base, plan: "free", wordsUsedToday: 246 });
  assert(!over.ok);
  assert(over.problems.some((p) => p.code === "words_over_plan" && p.message.includes("4 are left today")));
  assert(planSession({ ...base, plan: "pro", wordsUsedToday: 100000 }).ok);
  const today = "2026-10-19T08:00:00.000+00:00";
  const row = { word_count: 100, chunks_written: 3, total_chunks: 10, created_at: today };
  assertEquals(unwrittenWordsToday(row, T0), 70);
  assertEquals(unwrittenWordsToday({ ...row, chunks_written: 10 }, T0), 0);
  assertEquals(unwrittenWordsToday(row, T0 + 86400000), 0);
});
