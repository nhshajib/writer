-- Marketing email consent, kept separate from session notifications.
--
-- * Off by default. Only adults (18+, age confirmed) can opt in; the database refuses anyone else.
-- * Every change is logged with its source, so consent can be shown later (GDPR/UK GDPR).
-- * Unsubscribing never needs a login: the marketing function records it from a signed link.
-- * marketing_emails records each plan-ended email once, and doubles as the sending queue.

alter table public.profiles add column if not exists marketing_opt_in boolean not null default false;
alter table public.profiles add column if not exists marketing_opt_in_at timestamptz;
alter table public.profiles add column if not exists marketing_unsubscribed_at timestamptz;
-- marketing_updated_at > marketing_synced_at means the Resend audience still needs this change.
alter table public.profiles add column if not exists marketing_updated_at timestamptz;
alter table public.profiles add column if not exists marketing_synced_at timestamptz;

create index if not exists profiles_marketing_sync_idx
  on public.profiles(marketing_updated_at) where marketing_updated_at is not null;
create index if not exists profiles_marketing_pass_idx
  on public.profiles(day_pass_expires_at) where marketing_opt_in;

create table if not exists public.marketing_consent_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  opted_in boolean not null,
  source text not null check (source in ('signup', 'settings', 'unsubscribe_link', 'one_click', 'provider', 'age')),
  created_at timestamptz not null default now()
);
create index if not exists marketing_consent_events_user_idx on public.marketing_consent_events(user_id, created_at desc);
alter table public.marketing_consent_events enable row level security;
drop policy if exists "service only" on public.marketing_consent_events;
create policy "service only" on public.marketing_consent_events
  for all to service_role using (true) with check (true);
revoke all on public.marketing_consent_events from public, anon, authenticated;
grant all on public.marketing_consent_events to service_role;

create table if not exists public.marketing_emails (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('day_pass_ended', 'pro_ended')),
  -- Which pass or ending this is about, so each is emailed at most once.
  ref text not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  primary key (user_id, kind, ref)
);
create index if not exists marketing_emails_pending_idx on public.marketing_emails(created_at) where sent_at is null;
alter table public.marketing_emails enable row level security;
drop policy if exists "service only" on public.marketing_emails;
create policy "service only" on public.marketing_emails
  for all to service_role using (true) with check (true);
revoke all on public.marketing_emails from public, anon, authenticated;
grant all on public.marketing_emails to service_role;

-- Whether a profile may receive marketing at all: an adult whose age was confirmed.
create or replace function public.marketing_allowed(p public.profiles)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p.age_confirmed_at is not null and p.birth_year is not null and p.birth_month is not null
    and public.age_from(p.birth_year, p.birth_month) >= 18;
$$;
revoke all on function public.marketing_allowed(public.profiles) from public, anon, authenticated;

-- Shared by the signed-in setting and the unsubscribe link.
create or replace function public.apply_marketing_consent(owner uuid, opt_in boolean, change_source text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare p public.profiles;
begin
  select * into p from public.profiles where user_id = owner for update;
  if not found then raise exception 'No profile.'; end if;
  if opt_in and not public.marketing_allowed(p) then
    raise exception 'Marketing emails are for adults only.' using errcode = '42501';
  end if;
  if p.marketing_opt_in = opt_in then return opt_in; end if;
  update public.profiles set
    marketing_opt_in = opt_in,
    marketing_opt_in_at = case when opt_in then now() else marketing_opt_in_at end,
    marketing_unsubscribed_at = case when opt_in then null else now() end,
    marketing_updated_at = now()
  where user_id = owner;
  insert into public.marketing_consent_events(user_id, opted_in, source) values (owner, opt_in, change_source);
  return opt_in;
end;
$$;
revoke all on function public.apply_marketing_consent(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.apply_marketing_consent(uuid, boolean, text) to service_role;

-- The signed-in person's own choice, from sign-up or Settings.
create or replace function public.set_marketing_consent(opt_in boolean, change_source text default 'settings')
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if change_source not in ('signup', 'settings') then raise exception 'Invalid source.'; end if;
  return public.apply_marketing_consent(auth.uid(), opt_in, change_source);
end;
$$;
revoke all on function public.set_marketing_consent(boolean, text) from public, anon;
grant execute on function public.set_marketing_consent(boolean, text) to authenticated;

-- When a subscription ends, queue one "Pro has ended" email for opted-in adults.
create or replace function public.queue_pro_ended_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.subscription_status = 'canceled' and old.subscription_status is distinct from 'canceled'
    and new.marketing_opt_in and public.marketing_allowed(new) then
    insert into public.marketing_emails(user_id, kind, ref)
    values (new.user_id, 'pro_ended', to_char(now() at time zone 'utc', 'YYYY-MM-DD'))
    on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.queue_pro_ended_email() from public, anon, authenticated;
drop trigger if exists profiles_queue_pro_ended_email on public.profiles;
create trigger profiles_queue_pro_ended_email
  after update of subscription_status on public.profiles
  for each row execute function public.queue_pro_ended_email();

-- Queues "Day Pass has ended" emails, then claims up to max_rows pending emails to send.
-- Consent and age are checked again here, so an unsubscribe after queueing still wins.
create or replace function public.claim_marketing_emails(max_rows integer default 20)
returns table (user_id uuid, kind text, ref text, email text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  insert into public.marketing_emails(user_id, kind, ref)
  select p.user_id, 'day_pass_ended', p.day_pass_expires_at::text
  from public.profiles p
  where p.marketing_opt_in
    and p.day_pass_expires_at <= now() and p.day_pass_expires_at > now() - interval '2 days'
    and coalesce(p.subscription_status, '') not in ('active', 'trialing', 'past_due')
    and public.marketing_allowed(p)
  on conflict do nothing;

  return query
  with picked as (
    select m.user_id, m.kind, m.ref from public.marketing_emails m
    join public.profiles p on p.user_id = m.user_id
    where m.sent_at is null
      and (m.claimed_at is null or m.claimed_at < now() - interval '10 minutes')
      and m.created_at > now() - interval '7 days'
      and p.marketing_opt_in and public.marketing_allowed(p)
    order by m.created_at
    limit greatest(1, least(max_rows, 100))
    for update of m skip locked
  )
  update public.marketing_emails m set claimed_at = now()
  from picked, auth.users u
  where m.user_id = picked.user_id and m.kind = picked.kind and m.ref = picked.ref and u.id = m.user_id
  returning m.user_id, m.kind, m.ref, u.email::text;
end;
$$;
revoke all on function public.claim_marketing_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_marketing_emails(integer) to service_role;

-- Turning 18 is not consent, and a corrected birth date under 18 withdraws it.
create or replace function public.drop_marketing_when_minor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.marketing_opt_in and not public.marketing_allowed(new) then
    new.marketing_opt_in := false;
    new.marketing_unsubscribed_at := now();
    new.marketing_updated_at := now();
    insert into public.marketing_consent_events(user_id, opted_in, source) values (new.user_id, false, 'age');
  end if;
  return new;
end;
$$;
revoke all on function public.drop_marketing_when_minor() from public, anon, authenticated;
drop trigger if exists profiles_drop_marketing_when_minor on public.profiles;
create trigger profiles_drop_marketing_when_minor
  before update of birth_year, birth_month, age_confirmed_at on public.profiles
  for each row execute function public.drop_marketing_when_minor();

-- The account behind an email address, for unsubscribes reported by the email provider.
create or replace function public.marketing_user_by_email(address text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from auth.users where lower(email) = lower(address) limit 1;
$$;
revoke all on function public.marketing_user_by_email(text) from public, anon, authenticated;
grant execute on function public.marketing_user_by_email(text) to service_role;
