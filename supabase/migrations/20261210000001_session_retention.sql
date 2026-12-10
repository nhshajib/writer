-- Finished sessions are deleted 15 days after they finish, with their saved text and log.
-- Three days before, the owner gets a dashboard warning and can keep the session once,
-- for 30 more days. Daily word allowances live on profiles, so deleting a session never
-- gives words back.

alter table public.drips
  add column if not exists delete_after timestamptz,
  add column if not exists keep_extended_at timestamptz,
  add column if not exists delete_warned_at timestamptz;

comment on column public.drips.delete_after is
  'When a finished session (and its text and log) is deleted. Set when it finishes; null while active.';
comment on column public.drips.keep_extended_at is
  'When the owner kept the session for 30 more days. It can be kept once.';
comment on column public.drips.delete_warned_at is
  'When the 3-day deletion warning was sent, so it is sent once per deletion date.';

create or replace function public.drips_set_delete_after()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('completed', 'canceled', 'failed') then
    -- Only on the move into a finished state; later updates keep the date (and any extension).
    if tg_op = 'INSERT' or old.status not in ('completed', 'canceled', 'failed') then
      new.delete_after := coalesce(new.completed_at, now()) + interval '15 days';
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

drop trigger if exists drips_delete_after on public.drips;
create trigger drips_delete_after
  before insert or update of status on public.drips
  for each row execute function public.drips_set_delete_after();

-- Sessions that had already finished get the full 15 days from today, so everyone sees the warning first.
update public.drips
   set delete_after = now() + interval '15 days'
 where status in ('completed', 'canceled', 'failed') and delete_after is null;

create index if not exists drips_delete_after_idx on public.drips (delete_after) where delete_after is not null;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('drip_completed', 'drip_failed', 'drip_attention', 'drip_expiring'));
