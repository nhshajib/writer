-- Lighter scheduler claims.
--
-- Every minute the worker claims the sessions that have a part due. It used to
-- receive each session's whole text (every part, its formatting and the
-- approved source) even though one run can only write the parts due in the
-- next few minutes. The claim now returns the same columns, cut down to what a
-- run can use:
--   * chunks, chunk_deletions, action_kinds: the parts up to the end of the
--     run's window (the written text is still needed to check the document);
--   * chunk_formats: only the parts the run may write (earlier ones are null);
--   * source_chunks: only when the window reaches the end of the session,
--     which is the only time the worker compares against it.
-- The window uses the raw timetable. Writing hours, rests and retries only ever
-- delay a part, so no part a run could write falls outside it; the worker also
-- stops and hands over to the next tick if it ever reaches the window's end.

create or replace function public.jsonb_head(items jsonb, n integer, keep_from integer default 0)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when items is null or jsonb_typeof(items) <> 'array' then items
    else coalesce((
      select jsonb_agg(case when t.ord - 1 >= keep_from then t.item else 'null'::jsonb end order by t.ord)
      from jsonb_array_elements(items) with ordinality as t(item, ord)
      where t.ord <= n
    ), '[]'::jsonb)
  end;
$$;
revoke all on function public.jsonb_head(jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.jsonb_head(jsonb, integer, integer) to service_role;

-- How many parts a run claimed now could possibly reach.
create or replace function public.worker_window_end(
  total integer,
  written integer,
  pending integer,
  schedule jsonb,
  started timestamptz,
  shift_seconds integer,
  horizon timestamptz
)
returns integer
language sql
stable
set search_path = ''
as $$
  select case
    when started is null or schedule is null or jsonb_typeof(schedule) <> 'array'
      or jsonb_array_length(schedule) <> total then total
    else least(total, greatest(
      written + 1,
      coalesce(pending, 0) + 1,
      (
        select count(*)::integer
        from jsonb_array_elements(schedule) as s(offset_ms)
        where started + make_interval(secs => (s.offset_ms::text::numeric / 1000)::double precision)
          + make_interval(secs => coalesce(shift_seconds, 0)) <= horizon
      ) + 1
    ))
  end;
$$;
revoke all on function public.worker_window_end(integer, integer, integer, jsonb, timestamptz, integer, timestamptz)
  from public, anon, authenticated;
grant execute on function public.worker_window_end(integer, integer, integer, jsonb, timestamptz, integer, timestamptz)
  to service_role;

create or replace function public.claim_due_worker_drips(
  max_rows integer default 10,
  lease_seconds integer default 240,
  lookahead_seconds integer default 60
)
returns setof public.worker_drip_rows
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    update public.drips d
    set status = 'running',
        next_run_at = now() + make_interval(secs => lease_seconds),
        lease_id = gen_random_uuid()
    where d.id in (
      select candidate.id
      from public.drips candidate
      join public.profiles p on p.user_id = candidate.user_id
      where candidate.status in ('scheduled', 'running') and candidate.provider <> 'microsoft'
        and candidate.next_run_at <= now() + make_interval(secs => lookahead_seconds)
      -- A bounded preference, not starvation: an older Free session overtakes
      -- newer paid work after 20 seconds. Actual edits never happen early.
      order by candidate.next_run_at - case
        when p.plan = 'pro' or p.day_pass_expires_at > now() then interval '20 seconds'
        else interval '0 seconds'
      end
      limit least(greatest(max_rows, 0), 50)
      for update of candidate skip locked
    )
    returning d.*
  )
  select c.id, c.user_id, c.document_id,
    public.jsonb_head(c.chunks, w.n),
    public.jsonb_head(c.chunk_deletions, w.n),
    public.jsonb_head(c.action_kinds, w.n),
    case when w.n >= c.total_chunks then c.source_chunks else null end,
    c.source_unit_ends, c.total_chunks, c.chunks_written, c.schedule, c.session_started_at,
    c.schedule_shift_seconds, c.attempts, c.conflict_runs, c.pending_index, c.pending_revision,
    c.pending_doc_length, c.retry_at, c.last_revision_id, c.last_written_at, c.resync_index, c.resync_tail,
    c.document_baseline_length, c.preflight_at,
    public.jsonb_head(c.chunk_formats, w.n, least(c.chunks_written, coalesce(c.pending_index, c.chunks_written))),
    c.connection_id, c.lease_id, c.document_title, c.document_url, c.word_count, c.insert_target, c.work_window,
    c.access_expires_at, c.breaks
  from claimed c
  cross join lateral (
    select public.worker_window_end(
      c.total_chunks, c.chunks_written, c.pending_index, c.schedule, c.session_started_at,
      c.schedule_shift_seconds, now() + make_interval(secs => lease_seconds + lookahead_seconds + 60)
    ) as n
  ) w;
$$;
revoke all on function public.claim_due_worker_drips(integer, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_due_worker_drips(integer, integer, integer) to service_role;
