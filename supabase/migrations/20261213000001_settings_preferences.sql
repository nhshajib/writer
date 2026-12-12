-- Settings: time zone, how long finished sessions are kept, more email choices,
-- and more session defaults (document, mistakes level, writing hours).

-- True for a time zone name PostgreSQL knows, such as Asia/Dhaka.
create or replace function public.is_time_zone(zone text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  perform now() at time zone zone;
  return true;
exception when others then
  return false;
end;
$$;

alter table public.profiles
  add column if not exists time_zone text check (time_zone is null or (length(time_zone) between 1 and 64 and time_zone ~ '^[A-Za-z0-9_+\-/]+$' and public.is_time_zone(time_zone))),
  add column if not exists keep_finished_days smallint not null default 15 check (keep_finished_days in (7, 15, 30)),
  add column if not exists email_on_started boolean not null default false,
  add column if not exists email_on_expiring boolean not null default true,
  add column if not exists email_weekly boolean not null default false,
  add column if not exists weekly_email_at timestamptz;

comment on column public.profiles.time_zone is 'IANA time zone for writing hours and email times. Null: the browser''s.';
comment on column public.profiles.keep_finished_days is 'Days a finished session is kept before it is deleted (7, 15 or 30).';
comment on column public.profiles.weekly_email_at is 'When the last weekly summary email went out.';

grant update (time_zone, keep_finished_days, email_on_started, email_on_expiring, email_weekly)
  on public.profiles to authenticated;

-- A finished session's deletion date follows its owner's choice.
create or replace function public.drips_set_delete_after()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  keep_days integer;
begin
  if new.status in ('completed', 'canceled', 'failed') then
    -- Only on the move into a finished state; later updates keep the date (and any extension).
    if tg_op = 'INSERT' or old.status not in ('completed', 'canceled', 'failed') then
      select coalesce(p.keep_finished_days, 15) into keep_days from public.profiles p where p.user_id = new.user_id;
      new.delete_after := coalesce(new.completed_at, now()) + make_interval(days => coalesce(keep_days, 15));
      new.keep_extended_at := null;
      new.delete_warned_at := null;
    end if;
  else
    new.delete_after := null;
    new.keep_extended_at := null;
    new.delete_warned_at := null;
  end if;
  return new;
end;
$$;

-- Changing the choice moves the date of sessions already finished (not ones kept with "Keep").
-- A shorter choice never deletes without the 3-day warning first.
create or replace function public.profiles_apply_keep_days()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.drips d
     set delete_after = greatest(
           coalesce(d.completed_at, d.updated_at, now()) + make_interval(days => new.keep_finished_days),
           now() + interval '3 days 1 hour'),
         delete_warned_at = null
   where d.user_id = new.user_id
     and d.status in ('completed', 'canceled', 'failed')
     and d.keep_extended_at is null
     and d.delete_after is not null;
  return new;
end;
$$;
revoke all on function public.profiles_apply_keep_days() from public, anon, authenticated;

drop trigger if exists profiles_apply_keep_days on public.profiles;
create trigger profiles_apply_keep_days
  after update of keep_finished_days on public.profiles
  for each row when (old.keep_finished_days is distinct from new.keep_finished_days)
  execute function public.profiles_apply_keep_days();

create or replace function public.set_session_defaults(defaults jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  key text;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.';
  end if;
  if defaults is null or jsonb_typeof(defaults) <> 'object' then
    raise exception 'Defaults must be an object.';
  end if;
  for key in select jsonb_object_keys(defaults) loop
    if key not in ('rhythm', 'minutes', 'word_grouping', 'unit', 'writing_blocks', 'target', 'mistakes', 'work_window') then
      raise exception 'Unknown session default: %', key;
    end if;
  end loop;
  if defaults ? 'rhythm' and coalesce(defaults ->> 'rhythm', '') not in ('natural', 'steady', 'drafting') then
    raise exception 'Choose Natural, Steady or Drafting.';
  end if;
  if defaults ? 'minutes' and (
    jsonb_typeof(defaults -> 'minutes') <> 'number'
    or (defaults ->> 'minutes')::numeric <> floor((defaults ->> 'minutes')::numeric)
    or (defaults ->> 'minutes')::numeric not between 1 and 10080
  ) then
    raise exception 'The finish time must be between 1 minute and 1 week.';
  end if;
  if defaults ? 'word_grouping' and coalesce(defaults ->> 'word_grouping', '') not in ('random', 'single') then
    raise exception 'Choose single words or random word groups.';
  end if;
  if defaults ? 'unit' and coalesce(defaults ->> 'unit', '') not in ('word', 'sentence', 'paragraph', 'character', 'chunk') then
    raise exception 'Choose a supported step size.';
  end if;
  if defaults ? 'target' and coalesce(defaults ->> 'target', '') not in ('new', 'ask') then
    raise exception 'Choose a new document or ask each time.';
  end if;
  if defaults ? 'mistakes' and coalesce(defaults ->> 'mistakes', '') not in ('few', 'more') then
    raise exception 'Choose a few or more mistakes.';
  end if;
  if defaults ? 'work_window' then
    if jsonb_typeof(defaults->'work_window') <> 'object' then
      raise exception 'Choose valid writing hours.';
    end if;
    for key in select jsonb_object_keys(defaults->'work_window') loop
      if key not in ('start', 'end') then raise exception 'Unknown writing-hours setting.'; end if;
    end loop;
    if coalesce(defaults->'work_window'->>'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(defaults->'work_window'->>'end', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or defaults->'work_window'->>'start' = defaults->'work_window'->>'end' then
      raise exception 'Writing hours need a different start and end time.';
    end if;
  end if;

  if defaults ? 'writing_blocks' then
    if jsonb_typeof(defaults->'writing_blocks') <> 'object' then
      raise exception 'Choose valid writing blocks.';
    end if;
    for key in select jsonb_object_keys(defaults->'writing_blocks') loop
      if key not in ('block_seconds','break_seconds') then raise exception 'Unknown writing-block setting.'; end if;
    end loop;
    if jsonb_typeof(defaults->'writing_blocks'->'block_seconds') is distinct from 'number'
      or jsonb_typeof(defaults->'writing_blocks'->'break_seconds') is distinct from 'number' then
      raise exception 'Choose valid writing and break lengths.';
    end if;
    if (defaults->'writing_blocks'->>'block_seconds')::numeric not between 300 and 43200
      or (defaults->'writing_blocks'->>'break_seconds')::numeric not between 900 and 28800
      or (defaults->'writing_blocks'->>'block_seconds')::numeric <> floor((defaults->'writing_blocks'->>'block_seconds')::numeric)
      or (defaults->'writing_blocks'->>'break_seconds')::numeric <> floor((defaults->'writing_blocks'->>'break_seconds')::numeric) then
      raise exception 'Writing blocks allow 5 minutes to 12 hours; breaks allow 15 minutes to 8 hours.';
    end if;
  end if;

  update public.profiles set session_defaults = defaults where user_id = auth.uid();
  return defaults;
end;
$$;
revoke execute on function public.set_session_defaults(jsonb) from public, anon;
grant execute on function public.set_session_defaults(jsonb) to authenticated;

create index if not exists profiles_weekly_email_idx on public.profiles (weekly_email_at) where email_weekly;

-- "Email me when a session starts": sent once per session, after its first part is written.
alter table public.drips add column if not exists started_email_at timestamptz;
-- Sessions already under way don't get a late "started" email after this deploy.
update public.drips set started_email_at = now() where started_email_at is null and chunks_written > 0;
create index if not exists drips_started_email_idx on public.drips (created_at)
  where started_email_at is null and chunks_written > 0;
