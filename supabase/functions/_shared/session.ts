/**
 * The insertion engine: runs one session for one worker window.
 *
 * Each insertion is a real document edit made at its scheduled time:
 *
 *   1. wait until the unit is due (never sooner than MIN_GAP after the last one)
 *   2. check the session is still running and this worker still holds it
 *   3. check the document still ends with the text TypeWit put there; if not,
 *      the insertion position is uncertain, so pause and ask the user
 *   4. record "about to write unit i at revision R" (write-ahead)
 *   5. insert at the end, refused by Google if the document changed after R
 *   6. record the unit as confirmed
 *
 * If the worker dies between 5 and 6, the write-ahead record lets the next run
 * work out from the document whether the unit landed, so nothing is written
 * twice or skipped. When the session falls behind (outage, retries), the rest
 * of the schedule moves later instead of catching up in a burst.
 *
 * Pure apart from the provider and store, so it is tested with fakes.
 */

import { type AccessProblem, checkAccess } from "./access.ts";
import { type DraftActionKind, executionText } from "./drafting.ts";
import { bodyContent, endsWithTail } from "./doctext.ts";
import { dayPassScheduleProblem } from "./writingBlocks.ts";
import { windowSchedule, type WorkWindow, writingClock } from "./workWindow.ts";
import {
  type DocProvider,
  type DocState,
  HEADING_MISSING,
  HEADING_NO_SPACE,
  ProviderError,
} from "./providers/types.ts";
import type { PlannedBreak } from "./pacing.ts";
import type { ChunkFormat } from "./markdown.ts";
import { backoffSeconds, MIN_GAP_SECONDS, plannedAt } from "./schedule.ts";

/**
 * When the last unit is expected, counting the closed hours still ahead. Stored schedules don't
 * include writing-hour waits (the runner adds them as it reaches them), so a plain projection
 * would show an early finish.
 */
export function projectedFinish(
  row: {
    session_started_at: string;
    schedule: number[];
    schedule_shift_seconds: number;
    work_window?: WorkWindow | null;
  },
  from: number,
): number {
  const last = row.schedule.length - 1;
  const plain = plannedAt(row, last);
  if (!row.work_window || from > last || from < 0) return plain;
  try {
    const start = plannedAt(row, from);
    const ahead = row.schedule.slice(from).map((offset) => offset - row.schedule[from]);
    return start + (windowSchedule(ahead, start, row.work_window).at(-1) ?? 0);
  } catch {
    return plain;
  }
}

export { bodyContent, endsWithTail };

export const MAX_ATTEMPTS = 6;
/** Rate-limit (429) retries before pausing: about 30 minutes at one try a minute. */
export const MAX_QUOTA_RETRIES = 30;
const QUOTA_STEP = 1000;
/** Running this much later than planned shifts the rest of the schedule. */
export const LATE_TOLERANCE_MS = 15_000;
/** Quick re-checks when the user is typing at the same moment as an insertion. */
export const CONFLICT_RETRIES = 3;
export const MAX_CONFLICT_RUNS = 5;
export const CONFLICT_RETRY_MS = 1_500;
/** Characters of the document kept as the anchor when the user continues after their own edits. */
export const RESYNC_TAIL_CHARS = 1_000;

/**
 * Worker timing. pg_cron ticks at the start of every minute; each tick claims
 * sessions due within the next minute, and the worker waits for each
 * insertion's exact time. Before leaving a unit to a later tick, the worker
 * checks that a tick will come before the unit is due (allowing for cron
 * jitter); if not, it waits and enters the unit itself. So no unit is late
 * because of tick boundaries. A run never goes past MAX_RUN_MS (the platform
 * stops workers at 150 s), and the lease outlasts it so no other tick claims
 * a session a live worker is still running.
 */
export const TICK_MS = 60_000;
export const TICK_JITTER_MS = 3_000;
export const CLAIM_LOOKAHEAD_SECONDS = 60;
export const MAX_RUN_MS = 135_000;
export const LEASE_SECONDS = 240;

/** The first tick that will certainly claim after `now`. */
export function nextTickAfter(now: number): number {
  return (Math.floor((now + TICK_JITTER_MS) / TICK_MS) + 1) * TICK_MS;
}

export type Attention =
  | "document_changed"
  | "confirm_last_part"
  | "reconnect"
  | "document_unavailable"
  | "unreachable"
  | "insert_rejected"
  | "not_editable"
  | "heading_missing"
  | "access_expired";

export const ATTENTION_MESSAGE: Record<Attention, string> = {
  access_expired:
    "Your Day Pass has expired. Get another pass or upgrade to Pro to resume. Text already entered stays in the document.",
  document_changed: "The end of the document no longer matches what TypeWit entered, so it can't tell where the " +
    "next part belongs. Undo or move the text that was added or changed after TypeWit's text, or choose to " +
    "continue after the document's current end.",
  confirm_last_part: "TypeWit was interrupted while entering a part and can't tell from the document whether it " +
    "landed. Check the end of the document and tell TypeWit whether the part is there.",
  reconnect: "Google access stopped working. Reconnect your Google account, then resume.",
  document_unavailable: "TypeWit can no longer open the document. It may have been deleted, or access was removed.",
  unreachable:
    "The document couldn't be reached for a while. Nothing was entered while it was down. Resume to try again.",
  insert_rejected: "The document refused the insertion.",
  heading_missing: "TypeWit can't find a place under the heading it was adding text to. Make sure the heading is " +
    "still in the document and its section ends with an empty line, then resume.",
  not_editable: "The document isn't editable with this Google account (it may be view or comment only). " +
    "Ask for edit access, then resume.",
};

/** How a failed Test connection before the first insertion pauses the session. */
const PREFLIGHT_ATTENTION: Partial<Record<AccessProblem, Attention>> = {
  permission_missing: "reconnect",
  not_found: "document_unavailable",
  not_editable: "not_editable",
  location_uncertain: "document_changed",
  heading_missing: "heading_missing",
};

/** The `drips` columns the engine reads. */
export interface SessionRow {
  breaks?: PlannedBreak[];
  work_window?: WorkWindow | null;
  access_expires_at?: string | null;
  id: string;
  user_id: string;
  document_id: string;
  chunks: string[];
  /** Execution metadata for optional Pro simulated drafting. Legacy rows omit it. */
  chunk_deletions?: number[] | null;
  action_kinds?: DraftActionKind[] | null;
  source_chunks?: string[] | null;
  source_unit_ends?: number[] | null;
  total_chunks: number;
  chunks_written: number;
  schedule: number[];
  session_started_at: string;
  schedule_shift_seconds: number;
  attempts: number;
  /** Consecutive runs exhausted by concurrent document edits. Missing on legacy rows. */
  conflict_runs?: number;
  pending_index: number | null;
  pending_revision: string | null;
  pending_doc_length: number | null;
  retry_at: string | null;
  last_revision_id: string | null;
  last_written_at: string | null;
  resync_index: number;
  resync_tail: string;
  document_baseline_length: number | null;
  /** When the Test connection before the first insertion passed. */
  preflight_at: string | null;
  /** Markdown sessions (Pro): the headings, bold, italic and bullets of each unit. */
  chunk_formats?: ChunkFormat[] | null;
}

export type SessionPatch = Partial<
  Omit<
    SessionRow,
    | "id"
    | "user_id"
    | "document_id"
    | "chunks"
    | "breaks"
    | "total_chunks"
    | "schedule"
    | "chunk_formats"
    | "chunk_deletions"
    | "action_kinds"
    | "source_chunks"
    | "source_unit_ends"
  > & {
    status: "running" | "paused" | "completed";
    next_run_at: string | null;
    lease_id: string | null;
    paused_at: string | null;
    completed_at: string | null;
    attention: Attention | null;
    last_error: string | null;
    deadline_at: string | null;
  }
>;

export interface SessionEvent {
  kind:
    | "chunk_written"
    | "schedule_shifted"
    | "retry_scheduled"
    | "attention"
    | "paused"
    | "completed"
    | "connection_checked"
    | "insertion_uncertain";
  detail: Record<string, unknown>;
}

export interface SessionStore {
  /** Fresh status and lease, read right before each write. */
  control(
    id: string,
  ): Promise<
    { status: string; lease_id: string | null; chunks_written?: number; access_expires_at?: string | null } | null
  >;
  /** Applies the patch only while `lease` is held and the session is running. */
  update(id: string, lease: string, patch: SessionPatch): Promise<boolean>;
  /**
   * Records a confirmed insertion. Guarded by chunks_written rather than the
   * lease: a unit that landed is recorded even if the user paused meanwhile.
   */
  confirm(id: string, expectedWritten: number, patch: SessionPatch): Promise<boolean>;
  log(row: SessionRow, events: SessionEvent[]): Promise<void>;
}

export interface EngineDeps {
  provider: DocProvider;
  store: SessionStore;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Epoch ms after which this run must not start waiting for another insertion. */
  deadline: number;
}

export type Outcome = "waiting" | "retrying" | "paused" | "completed" | "lost";

/** The text the document must end with before unit `upTo` is inserted. */
export function expectedTail(
  row: Pick<SessionRow, "chunks" | "chunk_deletions" | "resync_index" | "resync_tail">,
  upTo: number,
): string {
  return executionText(row.chunks, row.chunk_deletions, row.resync_index, upTo, row.resync_tail);
}

/** A correction may only remove transient text since the last fully confirmed source unit. */
export function correctionDeleteCount(
  row: Pick<SessionRow, "chunks" | "chunk_deletions" | "source_unit_ends" | "resync_index">,
  index: number,
): number {
  const count = row.chunk_deletions?.[index] ?? 0;
  if (!Number.isInteger(count) || count < 0) throw new ProviderError("permanent", "Invalid correction length.");
  if (count === 0) return 0;
  const boundary = Math.max(row.resync_index, ...(row.source_unit_ends ?? []).filter((end) => end <= index), 0);
  const owned = executionText(row.chunks, row.chunk_deletions, boundary, index);
  if (count > owned.length) {
    throw new ProviderError("permanent", "A correction cannot remove confirmed or pre-existing text.");
  }
  const removed = owned.slice(-count);
  if (/[\r\n]/u.test(removed)) {
    throw new ProviderError("permanent", "A simulated correction cannot cross paragraph boundaries.");
  }
  return count;
}

export type PendingVerdict = "written" | "not_written" | "ambiguous" | "changed";

/** Works out from the document whether an interrupted insertion landed. */
export function judgePending(
  row: Pick<
    SessionRow,
    "chunks" | "chunk_deletions" | "resync_index" | "resync_tail" | "pending_revision" | "pending_doc_length"
  >,
  index: number,
  doc: { revisionId: string; text: string },
): PendingVerdict {
  // Nothing changed since we checked it: the write never happened.
  if (row.pending_revision !== null && doc.revisionId === row.pending_revision) return "not_written";
  const withUnit = endsWithTail(doc.text, expectedTail(row, index + 1));
  const withoutUnit = endsWithTail(doc.text, expectedTail(row, index));
  const removed = row.chunk_deletions?.[index] ?? 0;
  if (removed > 0) {
    // A backspace can leave an empty expected suffix. Do not treat that vacuous
    // tail match as proof that the deletion landed after an unrelated edit.
    const length = bodyContent(doc.text).length;
    if (row.pending_doc_length === null) return "ambiguous";
    if (withUnit && length === row.pending_doc_length + row.chunks[index].length - removed) return "written";
    if (withoutUnit && length === row.pending_doc_length) return "not_written";
    return withUnit || withoutUnit ? "ambiguous" : "changed";
  }
  if (withUnit && !withoutUnit) return "written";
  if (withoutUnit && !withUnit) {
    if (
      !expectedTail(row, index) && row.pending_doc_length !== null &&
      bodyContent(doc.text).length !== row.pending_doc_length
    ) return "changed";
    return "not_written";
  }
  if (withUnit && withoutUnit) {
    // Both fit (always true before the first unit, or when a unit repeats
    // the text before it). The length decides unless something else changed too.
    const length = bodyContent(doc.text).length;
    if (row.pending_doc_length !== null) {
      if (length === row.pending_doc_length + row.chunks[index].length - (row.chunk_deletions?.[index] ?? 0)) {
        return "written";
      }
      if (length === row.pending_doc_length) return "not_written";
    }
    return "ambiguous";
  }
  return "changed";
}

const iso = (ms: number) => new Date(ms).toISOString();

export async function runSession(initial: SessionRow, lease: string, deps: EngineDeps): Promise<Outcome> {
  try {
    return await runSessionWindow(initial, lease, deps);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // Store failures must retry, not become document failures.
    const message = ATTENTION_MESSAGE.insert_rejected + " The saved execution is invalid.";
    const ok = await deps.store.update(initial.id, lease, {
      status: "paused",
      paused_at: iso(deps.now()),
      next_run_at: null,
      lease_id: null,
      attention: "insert_rejected",
      last_error: message,
    });
    if (ok) await deps.store.log(initial, [{ kind: "attention", detail: { reason: "insert_rejected", message } }]);
    return ok ? "paused" : "lost";
  }
}

async function runSessionWindow(initial: SessionRow, lease: string, deps: EngineDeps): Promise<Outcome> {
  const { provider, store } = deps;
  const row: SessionRow = { ...initial, chunks: initial.chunks, schedule: initial.schedule };
  const total = row.total_chunks;
  let conflicts = 0;
  let operations = 0;
  // Leave room for an in-flight read/write and its confirmation. Each loop is
  // bounded even if a malformed legacy schedule contains no waits.
  const exhausted = () => deps.now() >= deps.deadline - 30_000 || operations >= 96;
  const yieldRun = async (): Promise<Outcome> => {
    const next = Math.max(
      deps.now(),
      row.retry_at ? Date.parse(row.retry_at) : 0,
      row.chunks_written < total ? plannedAt(row, row.chunks_written) : deps.now(),
    );
    const ok = await store.update(row.id, lease, { next_run_at: iso(next), lease_id: null });
    return ok ? "waiting" : "lost";
  };
  provider.setRunBudget?.(deps.deadline, 512);
  if (exhausted()) return await yieldRun();

  const log = (...events: SessionEvent[]) => store.log(row, events);
  const nextWritingTime = row.work_window ? writingClock(row.work_window) : (at: number) => at;
  const expired = async () => {
    if (!row.access_expires_at || Date.parse(row.access_expires_at) > deps.now()) return false;
    const fresh = await store.control(row.id);
    if (fresh && Object.hasOwn(fresh, "access_expires_at")) row.access_expires_at = fresh.access_expires_at;
    return Boolean(row.access_expires_at && Date.parse(row.access_expires_at) <= deps.now());
  };

  const pause = async (attention: Attention, detail = ""): Promise<Outcome> => {
    const message = detail ? `${ATTENTION_MESSAGE[attention]} ${detail}` : ATTENTION_MESSAGE[attention];
    const ok = await store.update(row.id, lease, {
      status: "paused",
      paused_at: iso(deps.now()),
      next_run_at: null,
      lease_id: null,
      attention,
      last_error: message,
      pending_index: row.pending_index,
      pending_revision: row.pending_revision,
      pending_doc_length: row.pending_doc_length,
    });
    if (!ok) return "lost";
    await log(
      { kind: "attention", detail: { reason: attention, message, at_part: row.chunks_written + 1 } },
      { kind: "paused", detail: { by: "system", reason: attention } },
    );
    return "paused";
  };

  const fail = async (error: unknown): Promise<Outcome> => {
    const kind = error instanceof RangeError ? "permanent" : error instanceof ProviderError ? error.kind : "transient";
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof ProviderError && error.code === "not_editable") return await pause("not_editable");
    if (kind === "auth") return await pause("reconnect", message);
    if (error instanceof ProviderError && (error.code === HEADING_MISSING || error.code === HEADING_NO_SPACE)) {
      return await pause("heading_missing");
    }
    if (kind === "permanent") {
      const status = error instanceof ProviderError ? error.status : undefined;
      return await pause(status === 404 || status === 403 ? "document_unavailable" : "insert_rejected", message);
    }
    // Quota pressure is not a broken connection. Back off without consuming
    // the finite outage budget, retaining write-ahead recovery information.
    // Quota retries are counted separately (in thousands) so they have their
    // own, longer budget instead of retrying forever.
    const quota = error instanceof ProviderError && error.status === 429;
    const outages = row.attempts % QUOTA_STEP;
    const quotaRetries = Math.floor(row.attempts / QUOTA_STEP) + (quota ? 1 : 0);
    const attempts = (outages + (quota ? 0 : 1)) + quotaRetries * QUOTA_STEP;
    if (outages + (quota ? 0 : 1) >= MAX_ATTEMPTS || quotaRetries >= MAX_QUOTA_RETRIES) {
      row.attempts = attempts;
      return await pause(
        "unreachable",
        quota ? "Google kept limiting requests for about half an hour. Resume to try again." : message,
      );
    }
    const delay = backoffSeconds(attempts % QUOTA_STEP);
    const retryAt = iso(deps.now() + delay * 1000);
    const ok = await store.update(row.id, lease, {
      attempts,
      last_error: message,
      next_run_at: retryAt,
      retry_at: retryAt,
      lease_id: null,
      pending_index: row.pending_index,
      pending_revision: row.pending_revision,
    });
    if (!ok) return "lost";
    await log({
      kind: "retry_scheduled",
      detail: { attempts: (attempts % QUOTA_STEP) + quotaRetries, delay_seconds: delay, error: message },
    });
    return "retrying";
  };

  if (await expired()) return await pause("access_expired");
  const firstOpening = nextWritingTime(deps.now());
  if (firstOpening > deps.now()) {
    const ok = await store.update(row.id, lease, { next_run_at: iso(firstOpening), lease_id: null });
    return ok ? "waiting" : "lost";
  }
  // Test connection before the first insertion: can the document be opened and
  // edited, without changing it?
  if (row.chunks_written === 0 && row.pending_index === null && row.preflight_at === null) {
    const report = await checkAccess(provider, row.document_id, expectedTail(row, 0));
    await log({
      kind: "connection_checked",
      detail: {
        ok: report.ok,
        problem: report.problem,
        content_unchanged: report.content_unchanged,
        checks: report.checks.map((c) => ({ key: c.key, ok: c.ok })),
      },
    });
    if (!report.ok) {
      const attention = PREFLIGHT_ATTENTION[report.problem!];
      if (attention) return await pause(attention, report.message);
      return await fail(new ProviderError("transient", report.message));
    }
    row.preflight_at = iso(deps.now());
    if (!(await store.update(row.id, lease, { preflight_at: row.preflight_at }))) return "lost";
  }

  while (true) {
    if (row.chunks_written >= total && row.pending_index === null) return await complete(row, lease, deps);
    if (await expired()) return await pause("access_expired");
    const opening = nextWritingTime(deps.now());
    if (opening > deps.now()) {
      const ok = await store.update(row.id, lease, { next_run_at: iso(opening), lease_id: null });
      return ok ? "waiting" : "lost";
    }
    if (exhausted()) return await yieldRun();
    operations += 4;
    // An earlier run may have stopped between writing and recording a unit.
    if (row.pending_index !== null) {
      const index = row.pending_index;
      if (index !== row.chunks_written) {
        row.pending_index = null;
        row.pending_revision = null;
        row.pending_doc_length = null;
      } else {
        let doc;
        try {
          doc = await provider.readDocument(row.document_id);
        } catch (error) {
          return await fail(error);
        }
        const verdict = judgePending(row, index, doc);
        if (verdict === "ambiguous") return await pause("confirm_last_part");
        if (verdict === "changed") return await pause("document_changed");
        const now = deps.now();
        if (verdict === "written") {
          if (provider.finishPendingFormatting && row.chunk_formats?.[index]) {
            try {
              const formatted = await provider.finishPendingFormatting(
                row.document_id,
                row.chunks[index],
                row.chunk_formats[index],
                doc.revisionId,
              );
              if (formatted.revisionId) doc.revisionId = formatted.revisionId;
            } catch (error) {
              return await fail(error);
            }
          }
          const patch: SessionPatch = {
            chunks_written: index + 1,
            pending_index: null,
            pending_revision: null,
            pending_doc_length: null,
            last_revision_id: doc.revisionId,
            last_written_at: iso(now),
            attempts: 0,
            conflict_runs: 0,
            last_error: null,
          };
          if (!(await store.confirm(row.id, index, patch))) return "lost";
          Object.assign(row, patch);
          await log({
            kind: "chunk_written",
            detail: {
              index,
              written: index + 1,
              total,
              chars: row.chunks[index].length,
              deleted_chars: row.chunk_deletions?.[index] ?? 0,
              action_kind: row.action_kinds?.[index] ?? "insert",
              simulated: (row.action_kinds?.[index] ?? "insert") !== "insert",
              planned_at: iso(plannedAt(row, index)),
              actual_at: null,
              confirmed_at: iso(now),
              recovered: true,
              revision_id: doc.revisionId,
            },
          });
        } else {
          const clear = { pending_index: null, pending_revision: null, pending_doc_length: null };
          if (!(await store.update(row.id, lease, clear))) return "lost";
          Object.assign(row, clear);
        }
      }
    }

    const index = row.chunks_written;
    if (index >= total) return await complete(row, lease, deps);

    const rest = row.breaks?.find((b) => b.kind === "block" && b.after_index === index - 1);
    if (rest && row.last_written_at) {
      const plannedStart = Date.parse(row.session_started_at) + row.schedule_shift_seconds * 1000 + rest.start_ms;
      const by = Math.max(0, Math.ceil((Date.parse(row.last_written_at) - plannedStart) / 1000));
      if (by) {
        row.schedule_shift_seconds += by;
        if (
          !(await store.update(row.id, lease, {
            schedule_shift_seconds: row.schedule_shift_seconds,
            deadline_at: iso(projectedFinish(row, index)),
          }))
        ) return "lost";
      }
    }
    const due = plannedAt(row, index);
    const earliest = row.last_written_at ? Date.parse(row.last_written_at) + MIN_GAP_SECONDS * 1000 : 0;
    let target = Math.max(due, earliest, row.retry_at ? Date.parse(row.retry_at) : 0);
    const allowed = nextWritingTime(target);
    if (allowed > target) {
      row.schedule_shift_seconds += Math.ceil((allowed - target) / 1000);
      target = allowed;
      const ok = await store.update(row.id, lease, {
        next_run_at: iso(target),
        lease_id: null,
        schedule_shift_seconds: row.schedule_shift_seconds,
        deadline_at: iso(projectedFinish(row, index)),
      });
      return ok ? "waiting" : "lost";
    }
    // The claim loads only the parts this run can reach. If a run ever gets
    // past them, the next tick picks the session up with the following parts.
    if (index >= row.chunks.length) {
      const ok = await store.update(row.id, lease, {
        next_run_at: iso(target),
        lease_id: null,
        schedule_shift_seconds: row.schedule_shift_seconds,
      });
      return ok ? "waiting" : "lost";
    }
    // Leave it to a later tick only if one comes before it is due.
    const comingTick = (Math.floor(deps.now() / TICK_MS) + 1) * TICK_MS;
    // Release BEFORE the coming tick, including its jitter band. Keeping the
    // 240-second lease across that tick can hide a 4-second unit for a minute.
    if (target >= comingTick || target > deps.deadline - 30_000) {
      const ok = await store.update(row.id, lease, {
        next_run_at: iso(target),
        lease_id: null,
        schedule_shift_seconds: row.schedule_shift_seconds,
      });
      return ok ? "waiting" : "lost";
    }
    const wait = target - deps.now();
    if (wait > 0) await deps.sleep(wait);
    if (await expired()) return await pause("access_expired");
    if (exhausted()) return await yieldRun();

    const control = await store.control(row.id);
    if (!control || control.status !== "running" || control.lease_id !== lease) return "lost";
    if (Object.hasOwn(control, "access_expires_at")) row.access_expires_at = control.access_expires_at;
    if (await expired()) return await pause("access_expired");

    // Where is the insertion point? The document must still end with exactly
    // the text TypeWit entered.
    let revisionId: string;
    let docLength: number;
    let deleteCount = 0;
    let baseline: number | null = row.document_baseline_length;
    try {
      const doc = await provider.readDocument(row.document_id);
      revisionId = doc.revisionId;
      docLength = bodyContent(doc.text).length;
      if (!endsWithTail(doc.text, expectedTail(row, index))) return await pause("document_changed");
      deleteCount = correctionDeleteCount(row, index);
      if (deleteCount > 0 && !provider.replaceTail) {
        throw new ProviderError("permanent", "This document integration does not support simulated corrections.");
      }
      if (index === 0 && row.resync_index === 0 && baseline === null) baseline = docLength;
    } catch (error) {
      return await fail(error);
    }

    // Behind schedule: move the rest later rather than catching up in a burst.
    const now = deps.now();
    const late = now - due;
    if (late > LATE_TOLERANCE_MS) {
      const by = Math.ceil(late / 1000);
      row.schedule_shift_seconds += by;
      await log({
        kind: "schedule_shifted",
        detail: { by_seconds: by, reason: "behind_schedule", finish_at: iso(projectedFinish(row, index)) },
      });
    }

    if (await expired()) return await pause("access_expired");
    if (exhausted()) return await yieldRun();

    row.pending_index = index;
    row.pending_revision = revisionId;
    row.pending_doc_length = docLength;
    row.document_baseline_length = baseline;
    const marked = await store.update(row.id, lease, {
      pending_index: index,
      pending_revision: revisionId,
      pending_doc_length: docLength,
      document_baseline_length: baseline,
      schedule_shift_seconds: row.schedule_shift_seconds,
      deadline_at: iso(projectedFinish(row, index)),
    });
    if (!marked) return "lost";

    let result: { revisionId: string | null };
    try {
      result = deleteCount > 0
        ? await provider.replaceTail!(
          row.document_id,
          deleteCount,
          row.chunks[index],
          revisionId,
          row.chunk_formats?.[index],
        )
        : await provider.insertAtEnd(row.document_id, row.chunks[index], revisionId, row.chunk_formats?.[index]);
    } catch (error) {
      if (error instanceof ProviderError && error.kind !== "transient" && error.code !== "write_uncertain") {
        // Google refused it outright, so the unit is certainly not in the document.
        const clear = { pending_index: null, pending_revision: null, pending_doc_length: null };
        Object.assign(row, clear);
        if (!(await store.update(row.id, lease, clear))) return "lost";
      }
      if (error instanceof ProviderError && error.kind === "conflict") {
        // Reload the cursor after a race; never retry a unit another runner
        // already confirmed. Older stores may omit the optional cursor.
        const fresh = await store.control(row.id);
        if (
          !fresh || fresh.status !== "running" || fresh.lease_id !== lease ||
          (fresh.chunks_written !== undefined && fresh.chunks_written !== row.chunks_written)
        ) return "lost";
        if (exhausted()) return await yieldRun();
        // The user is typing at this moment. Check again shortly.
        if (++conflicts <= CONFLICT_RETRIES) {
          await deps.sleep(CONFLICT_RETRY_MS);
          continue;
        }
        row.conflict_runs = (row.conflict_runs ?? 0) + 1;
        if (row.conflict_runs >= MAX_CONFLICT_RUNS) {
          return await pause(
            "document_changed",
            "The document kept changing during several attempts. Pause other editing, check the insertion point, then resume.",
          );
        }
        const retryAt = iso(deps.now() + 15_000);
        const ok = await store.update(row.id, lease, {
          conflict_runs: row.conflict_runs,
          next_run_at: retryAt,
          retry_at: retryAt,
          lease_id: null,
        });
        return ok ? "retrying" : "lost";
      }
      // A transient failure leaves the write-ahead record in place: the write
      // may or may not have landed, and the next run checks the document.
      await log({
        kind: "insertion_uncertain",
        detail: {
          index,
          written: index,
          total,
          action_kind: row.action_kinds?.[index] ?? "insert",
          error: error instanceof Error ? error.message : String(error),
        },
      });
      return await fail(error);
    }

    conflicts = 0;
    const actual = deps.now();
    const patch: SessionPatch = {
      chunks_written: index + 1,
      pending_index: null,
      pending_revision: null,
      pending_doc_length: null,
      retry_at: null,
      last_revision_id: result.revisionId,
      last_written_at: iso(actual),
      attempts: 0,
      conflict_runs: 0,
      last_error: null,
    };
    const confirmed = await store.confirm(row.id, index, patch);
    Object.assign(row, patch);
    await log({
      kind: "chunk_written",
      detail: {
        index,
        written: index + 1,
        total,
        chars: row.chunks[index].length,
        deleted_chars: row.chunk_deletions?.[index] ?? 0,
        action_kind: row.action_kinds?.[index] ?? "insert",
        simulated: (row.action_kinds?.[index] ?? "insert") !== "insert",
        planned_at: iso(plannedAt(row, index)),
        actual_at: iso(actual),
        late_seconds: Math.round((actual - due) / 100) / 10,
        revision_id: result.revisionId,
        next_at: index + 1 < total ? iso(plannedAt(row, index + 1)) : null,
      },
    });
    if (!confirmed) return "lost";
  }
}

async function complete(row: SessionRow, lease: string, deps: EngineDeps): Promise<Outcome> {
  const fullTail = expectedTail(row, row.total_chunks);
  const detail: Record<string, unknown> = {};
  let verificationAttention: Attention | null = null;
  if (
    row.source_chunks &&
    executionText(row.chunks, row.chunk_deletions, 0, row.total_chunks) !== row.source_chunks.join("")
  ) {
    verificationAttention = "insert_rejected";
    detail.verify_error = "The completed execution does not match the approved source.";
  }
  try {
    const doc = await deps.provider.readDocument(row.document_id);
    const content = bodyContent(doc.text);
    detail.text_at_end_matches = content.endsWith(fullTail);
    if (!detail.text_at_end_matches) verificationAttention = "document_changed";
    // Exactly what was there before plus exactly the approved text, nothing else.
    if (row.resync_index === 0 && row.document_baseline_length !== null) {
      detail.document_is_baseline_plus_text = content.length === row.document_baseline_length + fullTail.length &&
        detail.text_at_end_matches === true;
    }
  } catch (error) {
    detail.text_at_end_matches = null;
    detail.verify_error = error instanceof Error ? error.message : String(error);
    verificationAttention =
      error instanceof ProviderError && (error.code === HEADING_MISSING || error.code === HEADING_NO_SPACE)
        ? "heading_missing"
        : error instanceof ProviderError && error.kind === "auth"
        ? "reconnect"
        : error instanceof ProviderError && error.kind === "permanent" && (error.status === 403 || error.status === 404)
        ? "document_unavailable"
        : "unreachable";
  }

  if (verificationAttention) {
    const message = `${ATTENTION_MESSAGE[verificationAttention]} Completion has not been confirmed.`;
    const paused = await deps.store.update(row.id, lease, {
      status: "paused",
      paused_at: iso(deps.now()),
      next_run_at: null,
      lease_id: null,
      attention: verificationAttention,
      last_error: message,
    });
    if (!paused) return "lost";
    await deps.store.log(row, [{
      kind: "attention",
      detail: { reason: verificationAttention, completion_unverified: true, ...detail },
    }, { kind: "paused", detail: { by: "system", reason: verificationAttention } }]);
    return "paused";
  }

  const finished = deps.now();
  if (deps.provider.summarizeRevisions && deps.now() < deps.deadline - 30_000) {
    try {
      detail.provider_revisions = await deps.provider.summarizeRevisions(
        row.document_id,
        row.session_started_at,
        iso(finished),
      );
    } catch (error) {
      detail.provider_revisions = { unavailable: error instanceof Error ? error.message : String(error) };
    }
  }

  const ok = await deps.store.update(row.id, lease, {
    status: "completed",
    completed_at: iso(finished),
    next_run_at: null,
    lease_id: null,
    last_error: null,
    attention: null,
  });
  if (!ok) return "lost";
  await deps.store.log(row, [{ kind: "completed", detail }]);
  return "completed";
}

// ---------------------------------------------------------------------------
// Resuming
// ---------------------------------------------------------------------------

export interface ResumeOptions {
  /** Answer to "confirm_last_part": is the interrupted part in the document? */
  last_part?: "present" | "absent";
  /** After "document_changed": accept the document's current end as the new insertion point. */
  continue_from_current_end?: boolean;
}

export type ResumableRow =
  & Pick<
    SessionRow,
    | "chunks"
    | "breaks"
    | "access_expires_at"
    | "work_window"
    | "chunk_deletions"
    | "action_kinds"
    | "source_chunks"
    | "source_unit_ends"
    | "total_chunks"
    | "chunks_written"
    | "schedule"
    | "schedule_shift_seconds"
    | "pending_index"
    | "pending_revision"
    | "pending_doc_length"
    | "resync_index"
    | "resync_tail"
  >
  & { session_started_at: string | null; paused_at: string | null; attention: string | null };

export type ResumeResult =
  | { ok: true; patch: Record<string, unknown>; detail: Record<string, unknown> }
  | { ok: false; attention: Attention; message: string };

/** Whether resuming needs a fresh look at the document first. */
export function resumeNeedsDocument(row: ResumableRow, options: ResumeOptions): boolean {
  return row.attention === "document_changed" || row.attention === "confirm_last_part" ||
    row.pending_index !== null || options.continue_from_current_end === true;
}

/**
 * Works out how to resume a paused session. The rest of the schedule moves
 * later by exactly the time it was paused, so the remaining spacing is kept
 * and nothing is crammed in. A session TypeWit paused itself is checked
 * against the document first (`doc`, required when resumeNeedsDocument).
 */
export function planResume(row: ResumableRow, now: number, doc: DocState | null, options: ResumeOptions): ResumeResult {
  let written = row.chunks_written;
  const patch: Record<string, unknown> = {};
  const detail: Record<string, unknown> = {};

  if (resumeNeedsDocument(row, options)) {
    if (!doc) throw new Error("planResume needs the document");

    // An interrupted insertion: decide from the document, or ask the user when it can't tell.
    if (row.pending_index !== null) {
      const verdict = row.pending_index === written ? judgePending(row, row.pending_index, doc) : "not_written";
      const answer = options.last_part;
      if (
        (row.chunk_deletions?.[row.pending_index] ?? 0) > 0 && answer &&
        ((answer === "present" && verdict !== "written") ||
          (answer === "absent" && verdict !== "not_written" && !options.continue_from_current_end))
      ) {
        return {
          ok: false,
          attention: "confirm_last_part",
          message:
            "A simulated edit cannot be forced present or absent while its result is uncertain. Restore the document to the expected insertion point and retry so Writer can verify it before deleting anything.",
        };
      }
      if (answer === "present" || (answer === undefined && verdict === "written")) {
        written = row.pending_index + 1;
      } else if (answer === undefined && verdict !== "not_written") {
        return { ok: false, attention: "confirm_last_part", message: ATTENTION_MESSAGE.confirm_last_part };
      }
      detail.last_part = answer ?? verdict;
      Object.assign(patch, {
        pending_index: null,
        pending_revision: null,
        pending_doc_length: null,
        chunks_written: written,
      });
    }

    if (
      options.continue_from_current_end && row.chunk_deletions?.some((n) => n > 0) && row.source_unit_ends &&
      written !== 0 && !row.source_unit_ends.includes(written)
    ) {
      return {
        ok: false,
        attention: "document_changed",
        message:
          "A simulated correction is unfinished. Restore the temporary text at the insertion point before resuming; continuing at another location could remove text you wrote.",
      };
    }
    if (options.continue_from_current_end) {
      Object.assign(patch, { resync_index: written, resync_tail: bodyContent(doc.text).slice(-RESYNC_TAIL_CHARS) });
      detail.continued_from_current_end = true;
    } else if (!endsWithTail(doc.text, expectedTail(row, written))) {
      return { ok: false, attention: "document_changed", message: ATTENTION_MESSAGE.document_changed };
    }
    patch.last_revision_id = doc.revisionId;
  }

  const pausedSeconds = row.paused_at ? Math.max(0, Math.ceil((now - Date.parse(row.paused_at)) / 1000)) : 0;
  const shift = row.schedule_shift_seconds + pausedSeconds;
  const scheduled = row.session_started_at !== null && row.schedule.length === row.total_chunks;
  const session = {
    session_started_at: row.session_started_at ?? "",
    schedule: row.schedule,
    schedule_shift_seconds: shift,
  };
  const nextAt = scheduled && written < row.total_chunks ? Math.max(now, plannedAt(session, written)) : now;
  const finishAt = scheduled
    ? iso(Math.max(nextAt, projectedFinish({ ...session, work_window: row.work_window }, written)))
    : null;

  if (row.access_expires_at && scheduled && written < row.total_chunks && row.breaks?.some((b) => b.kind === "block")) {
    const startsAt = Date.parse(row.session_started_at!) + shift * 1000;
    try {
      const remaining = row.schedule.slice(written);
      const projected = row.work_window ? windowSchedule(remaining, startsAt, row.work_window) : remaining;
      const rests = row.breaks.filter((b) => b.after_index >= written - 1).map((b) => ({
        ...b,
        after_index: b.after_index - written,
      }));
      const problem = dayPassScheduleProblem(projected, rests, startsAt, row.access_expires_at);
      if (problem) return { ok: false, attention: "access_expired", message: problem.message };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return {
        ok: false,
        attention: "access_expired",
        message: "This remaining schedule cannot fit your Day Pass access. Shorten it or upgrade to Pro.",
      };
    }
  }
  Object.assign(patch, {
    status: "scheduled",
    paused_at: null,
    attention: null,
    last_error: null,
    attempts: 0,
    conflict_runs: 0,
    retry_at: null,
    lease_id: null,
    schedule_shift_seconds: shift,
    next_run_at: iso(nextAt),
    deadline_at: finishAt,
  });
  Object.assign(detail, {
    paused_seconds: pausedSeconds,
    shift_seconds: shift,
    next_at: written < row.total_chunks ? iso(nextAt) : null,
    finish_at: finishAt,
    after_attention: row.attention,
  });
  return { ok: true, patch, detail };
}
