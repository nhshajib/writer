-- Private admin dashboard: who may see it, what they looked at, and the activity it reports on.
-- Everything here is reachable by the service role only; the `admin` Edge Function checks the
-- caller is in public.admins before calling any of these functions. No document text is exposed.

-- 1. Admins and their audit trail ---------------------------------------------------------------

create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_audit (
  id bigint generated always as identity primary key,
  admin_id uuid references auth.users (id) on delete set null,
  action text not null,
  target text,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_created_idx on public.admin_audit (created_at desc);

alter table public.admins enable row level security;
alter table public.admin_audit enable row level security;
revoke all on public.admins, public.admin_audit from public, anon, authenticated;
grant all on public.admins, public.admin_audit to service_role;

-- 2. Activity ------------------------------------------------------------------------------------

alter table public.profiles
  add column if not exists last_seen_at timestamptz,
  add column if not exists sessions_started integer not null default 0,
  add column if not exists sessions_finished integer not null default 0,
  add column if not exists words_written_total bigint not null default 0,
  add column if not exists first_session_at timestamptz,
  add column if not exists first_finished_at timestamptz,
  add column if not exists subscription_interval text,
  add column if not exists subscription_period_end timestamptz,
  add column if not exists subscription_cancel_at_period_end boolean;

-- One row per person per UTC day: whether they opened the app, and how many words were typed for them.
create table if not exists public.user_activity_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  active boolean not null default false,
  words integer not null default 0,
  primary key (user_id, day)
);
create index if not exists user_activity_days_day_idx on public.user_activity_days (day);
alter table public.user_activity_days enable row level security;
revoke all on public.user_activity_days from public, anon, authenticated;
grant all on public.user_activity_days to service_role;

-- Called by the API at most every five minutes per person (the caller checks last_seen_at first).
create or replace function public.touch_user_activity(uid uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set last_seen_at = now()
  where user_id = uid and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');
  if found then
    insert into public.user_activity_days (user_id, day, active)
    values (uid, (now() at time zone 'utc')::date, true)
    on conflict (user_id, day) do update set active = true where not public.user_activity_days.active;
  end if;
end;
$$;
revoke execute on function public.touch_user_activity(uuid) from public, anon, authenticated;
grant execute on function public.touch_user_activity(uuid) to service_role;

-- Words typed so far in a session, estimated from the parts written.
create or replace function public.drip_words_written(word_count integer, chunks_written integer, total_chunks integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when coalesce(total_chunks, 0) > 0
    then round(coalesce(word_count, 0)::numeric * least(coalesce(chunks_written, 0), total_chunks) / total_chunks)::integer
    else 0 end;
$$;

-- Lifetime counters survive the 15-day deletion of finished sessions.
create or replace function public.track_drip_usage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  delta integer;
begin
  if tg_op = 'INSERT' then
    update public.profiles
    set sessions_started = sessions_started + 1, first_session_at = coalesce(first_session_at, new.created_at)
    where user_id = new.user_id;
    delta := public.drip_words_written(new.word_count, new.chunks_written, new.total_chunks);
  else
    delta := public.drip_words_written(new.word_count, new.chunks_written, new.total_chunks)
      - public.drip_words_written(old.word_count, old.chunks_written, old.total_chunks);
    if new.status = 'completed' and old.status is distinct from 'completed' then
      update public.profiles
      set sessions_finished = sessions_finished + 1, first_finished_at = coalesce(first_finished_at, now())
      where user_id = new.user_id;
    end if;
  end if;
  if delta > 0 then
    update public.profiles set words_written_total = words_written_total + delta where user_id = new.user_id;
    insert into public.user_activity_days (user_id, day, words)
    values (new.user_id, (now() at time zone 'utc')::date, delta)
    on conflict (user_id, day) do update set words = public.user_activity_days.words + excluded.words;
  end if;
  return null;
end;
$$;
revoke execute on function public.track_drip_usage() from public, anon, authenticated;

drop trigger if exists drips_track_usage on public.drips;
create trigger drips_track_usage
after insert or update of chunks_written, status on public.drips
for each row execute function public.track_drip_usage();

-- 3. Backfill (runs once: only fills what is still empty) --------------------------------------

do $$
begin
  if not exists (select 1 from public.user_activity_days) then
    -- Days people signed up, last signed in, or created a session count as active days.
    insert into public.user_activity_days (user_id, day, active)
    select id, (created_at at time zone 'utc')::date, true from auth.users
    union
    select id, (last_sign_in_at at time zone 'utc')::date, true from auth.users where last_sign_in_at is not null
    union
    select user_id, (created_at at time zone 'utc')::date, true from public.drips
    on conflict do nothing;
    -- Words typed by sessions that still exist, on the day they last wrote.
    insert into public.user_activity_days (user_id, day, words)
    select user_id, (coalesce(last_written_at, updated_at) at time zone 'utc')::date,
      sum(public.drip_words_written(word_count, chunks_written, total_chunks))::integer
    from public.drips group by 1, 2
    having sum(public.drip_words_written(word_count, chunks_written, total_chunks)) > 0
    on conflict (user_id, day) do update set words = public.user_activity_days.words + excluded.words;

    update public.profiles p set
      last_seen_at = greatest(u.last_sign_in_at, d.last_created),
      sessions_started = coalesce(d.started, 0),
      sessions_finished = coalesce(d.finished, 0),
      words_written_total = coalesce(d.words, 0),
      first_session_at = d.first_created,
      first_finished_at = d.first_finished
    from auth.users u
    left join (
      select user_id, count(*) started, count(*) filter (where status = 'completed') finished,
        sum(public.drip_words_written(word_count, chunks_written, total_chunks)) words,
        min(created_at) first_created, max(created_at) last_created,
        min(completed_at) filter (where status = 'completed') first_finished
      from public.drips group by user_id
    ) d on d.user_id = u.id
    where p.user_id = u.id;
  end if;
end;
$$;

-- 4. Reports -------------------------------------------------------------------------------------

-- A plain-language plan for one profile row.
create or replace function public.admin_plan_label(
  plan public.plan_tier, status text, day_pass_expires_at timestamptz
)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when status = 'trialing' then 'trial'
    when status in ('past_due', 'unpaid') then 'past_due'
    when plan = 'pro' then 'pro'
    when day_pass_expires_at > now() then 'day_pass'
    when status = 'canceled' then 'canceled'
    else 'free' end;
$$;

create or replace function public.admin_overview()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with
  u as (select id, created_at from auth.users),
  p as (
    select p.*, public.admin_plan_label(p.plan, p.subscription_status, p.day_pass_expires_at) label
    from public.profiles p
  ),
  today as (select (now() at time zone 'utc')::date d),
  act as (select * from public.user_activity_days where day >= (select d from today) - 59),
  days as (select generate_series((select d from today) - 29, (select d from today), interval '1 day')::date d)
  select jsonb_build_object(
    'generated_at', now(),
    'users', jsonb_build_object(
      'total', (select count(*) from u),
      'new_today', (select count(*) from u where (created_at at time zone 'utc')::date = (select d from today)),
      'new_7d', (select count(*) from u where created_at > now() - interval '7 days'),
      'new_30d', (select count(*) from u where created_at > now() - interval '30 days')
    ),
    'active', jsonb_build_object(
      'today', (select count(distinct user_id) from act where active and day = (select d from today)),
      'd7', (select count(distinct user_id) from act where active and day > (select d from today) - 7),
      'd30', (select count(distinct user_id) from act where active and day > (select d from today) - 30),
      'typed_today', (select count(distinct user_id) from act where words > 0 and day = (select d from today)),
      'words_today', (select coalesce(sum(words), 0) from act where day = (select d from today)),
      'words_30d', (select coalesce(sum(words), 0) from act where day > (select d from today) - 30)
    ),
    'plans', jsonb_build_object(
      'free', (select count(*) from p where label = 'free'),
      'canceled', (select count(*) from p where label = 'canceled'),
      'day_pass', (select count(*) from p where label = 'day_pass'),
      'trial', (select count(*) from p where label = 'trial'),
      'pro', (select count(*) from p where label = 'pro'),
      'pro_monthly', (select count(*) from p where label = 'pro' and subscription_interval = 'month'),
      'pro_yearly', (select count(*) from p where label = 'pro' and subscription_interval = 'year'),
      'past_due', (select count(*) from p where label = 'past_due'),
      'cancelling', (select count(*) from p where label in ('pro', 'trial') and subscription_cancel_at_period_end)
    ),
    'revenue', jsonb_build_object(
      -- Pro with an unknown interval is counted as monthly until its next billing sync.
      'mrr_estimate', (select round(coalesce(sum(case when subscription_interval = 'year' then 5.00 else 6.99 end), 0), 2)
        from p where label = 'pro'),
      'day_passes_30d', (select count(*) from public.day_pass_purchases
        where activated_at > now() - interval '30 days' and refunded_at is null),
      'day_pass_revenue_30d', (select round(count(*) * 3.99, 2) from public.day_pass_purchases
        where activated_at > now() - interval '30 days' and refunded_at is null),
      'trials_started', (select count(*) from public.trial_claims),
      'trials_converted', (select count(*) from public.trial_claims t join p on p.user_id = t.user_id where p.label = 'pro')
    ),
    'sessions', jsonb_build_object(
      'running', (select count(*) from public.drips where status in ('running', 'scheduled') and attention is null),
      'paused', (select count(*) from public.drips where status = 'paused' and attention is null),
      'needs_attention', (select count(*) from public.drips where attention is not null and status not in ('completed', 'canceled')),
      'failed_7d', (select count(*) from public.drips where status = 'failed' and updated_at > now() - interval '7 days'),
      'late', (select count(*) from public.drips where status in ('running', 'scheduled') and next_run_at < now() - interval '5 minutes')
    ),
    'worker', (select jsonb_build_object('last_tick_at', last_tick_at, 'last_cleanup_at', last_cleanup_at)
      from public.worker_heartbeat where id = 1),
    'funnel', jsonb_build_object(
      'signed_up', (select count(*) from u),
      'connected', (select count(distinct user_id) from public.provider_connections where provider <> 'test'),
      'started', (select count(*) from p where sessions_started > 0),
      'finished', (select count(*) from p where sessions_finished > 0),
      'checkout', (select count(*) from p where stripe_customer_id is not null),
      'paid', (select count(distinct x.user_id) from (
        select user_id from public.day_pass_purchases
        union select user_id from public.trial_claims where user_id is not null
        union select user_id from p where label in ('pro', 'past_due')
      ) x)
    ),
    'marketing_opt_in', (select count(*) from p where marketing_opt_in),
    'series', (select jsonb_agg(jsonb_build_object(
        'day', days.d,
        'signups', (select count(*) from u where (u.created_at at time zone 'utc')::date = days.d),
        'active', (select count(*) from act where act.day = days.d and act.active),
        'words', (select coalesce(sum(words), 0) from act where act.day = days.d)
      ) order by days.d) from days)
  );
$$;

create or replace function public.admin_users(
  q text default null,
  plan_filter text default 'all',
  active_filter text default 'any',
  sort_by text default 'joined',
  lim integer default 50,
  off integer default 0
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with today as (select (now() at time zone 'utc')::date d),
  base as (
    select u.id, u.email::text email, coalesce(u.raw_app_meta_data ->> 'provider', 'email') provider,
      u.created_at, u.last_sign_in_at, p.last_seen_at, p.plan::text plan, p.subscription_status,
      p.subscription_interval, p.subscription_period_end, p.subscription_cancel_at_period_end,
      p.day_pass_expires_at, p.country, p.marketing_opt_in, p.sessions_started, p.sessions_finished,
      p.words_written_total,
      public.admin_plan_label(p.plan, p.subscription_status, p.day_pass_expires_at) label,
      exists (select 1 from public.user_activity_days a where a.user_id = u.id and a.active and a.day = (select d from today)) used_today,
      (select count(*) from public.user_activity_days a where a.user_id = u.id and a.active and a.day > (select d from today) - 7) days_7,
      (select count(*) from public.user_activity_days a where a.user_id = u.id and a.active and a.day > (select d from today) - 30) days_30,
      (select coalesce(sum(words), 0) from public.user_activity_days a where a.user_id = u.id and a.day > (select d from today) - 30) words_30d
    from auth.users u
    left join public.profiles p on p.user_id = u.id
  ),
  filtered as (
    select * from base
    where (q is null or q = '' or email ilike '%' || q || '%' or id::text = q)
      and case coalesce(plan_filter, 'all')
        when 'all' then true
        when 'paying' then label in ('pro', 'trial', 'day_pass', 'past_due')
        else label = plan_filter end
      and case coalesce(active_filter, 'any')
        when 'any' then true
        when 'today' then used_today
        when '7d' then days_7 > 0
        when '30d' then days_30 > 0
        when 'inactive30' then days_30 = 0
        when 'never_session' then coalesce(sessions_started, 0) = 0
        else true end
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'rows', coalesce((select jsonb_agg(to_jsonb(r)) from (
      select * from filtered
      order by
        case when sort_by = 'last_seen' then coalesce(last_seen_at, last_sign_in_at) end desc nulls last,
        case when sort_by = 'words' then words_written_total end desc nulls last,
        case when sort_by = 'sessions' then sessions_started end desc nulls last,
        created_at desc
      limit greatest(1, least(coalesce(lim, 50), 200)) offset greatest(0, coalesce(off, 0))
    ) r), '[]'::jsonb)
  );
$$;

create or replace function public.admin_user(uid uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when u.id is null then null else jsonb_build_object(
    'user', jsonb_build_object(
      'id', u.id, 'email', u.email, 'provider', coalesce(u.raw_app_meta_data ->> 'provider', 'email'),
      'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at, 'email_confirmed_at', u.email_confirmed_at
    ),
    'profile', (select jsonb_build_object(
      'plan', p.plan, 'label', public.admin_plan_label(p.plan, p.subscription_status, p.day_pass_expires_at),
      'subscription_status', p.subscription_status, 'subscription_interval', p.subscription_interval,
      'subscription_period_end', p.subscription_period_end,
      'subscription_cancel_at_period_end', p.subscription_cancel_at_period_end,
      'stripe_customer_id', p.stripe_customer_id, 'day_pass_expires_at', p.day_pass_expires_at,
      'last_seen_at', p.last_seen_at, 'country', p.country, 'time_zone', p.time_zone,
      'marketing_opt_in', p.marketing_opt_in, 'words_used_today', case when p.usage_date = current_date then p.words_used_today else 0 end,
      'sessions_started', p.sessions_started, 'sessions_finished', p.sessions_finished,
      'words_written_total', p.words_written_total, 'first_session_at', p.first_session_at,
      'first_finished_at', p.first_finished_at, 'agreed_terms_at', p.agreed_terms_at,
      'eligibility_blocked', p.eligibility_blocked_at is not null
    ) from public.profiles p where p.user_id = u.id),
    'connections', coalesce((select jsonb_agg(jsonb_build_object(
        'provider', c.provider, 'account_email', c.account_email, 'created_at', c.created_at
      ) order by c.created_at) from public.provider_connections c where c.user_id = u.id), '[]'::jsonb),
    'sessions', coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at desc) from (
        select d.id, d.document_title, d.provider, d.status, d.attention, d.word_count, d.chunks_written,
          d.total_chunks, d.mode, d.created_at, d.completed_at, d.deadline_at, d.last_error
        from public.drips d where d.user_id = u.id order by d.created_at desc limit 50
      ) s), '[]'::jsonb),
    'notifications', coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at desc) from (
        select kind, title, created_at, email_sent_at, read_at from public.notifications
        where user_id = u.id order by created_at desc limit 20
      ) n), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(jsonb_build_object('day', a.day, 'active', a.active, 'words', a.words) order by a.day desc)
      from public.user_activity_days a where a.user_id = u.id and a.day > current_date - 60), '[]'::jsonb),
    'day_passes', coalesce((select jsonb_agg(jsonb_build_object(
        'activated_at', d.activated_at, 'expires_at', d.expires_at, 'refunded_at', d.refunded_at
      ) order by d.activated_at desc) from public.day_pass_purchases d where d.user_id = u.id), '[]'::jsonb),
    'trial_claimed_at', (select t.claimed_at from public.trial_claims t where t.user_id = u.id limit 1)
  ) end
  from (select 1) one left join auth.users u on u.id = uid;
$$;

create or replace function public.admin_sessions(status_filter text default 'active', lim integer default 100)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from (
    select d.id, d.user_id, u.email::text email, d.document_title, d.provider, d.status, d.attention,
      d.word_count, d.chunks_written, d.total_chunks, d.mode, d.created_at, d.updated_at, d.completed_at,
      d.deadline_at, d.next_run_at, d.last_error
    from public.drips d join auth.users u on u.id = d.user_id
    where case coalesce(status_filter, 'active')
      when 'active' then d.status in ('scheduled', 'running', 'paused')
      when 'attention' then d.attention is not null and d.status not in ('completed', 'canceled')
      when 'failed' then d.status = 'failed'
      when 'completed' then d.status = 'completed'
      else true end
    order by d.updated_at desc
    limit greatest(1, least(coalesce(lim, 100), 300))
  ) s;
$$;

revoke execute on function public.admin_overview() from public, anon, authenticated;
revoke execute on function public.admin_users(text, text, text, text, integer, integer) from public, anon, authenticated;
revoke execute on function public.admin_user(uuid) from public, anon, authenticated;
revoke execute on function public.admin_sessions(text, integer) from public, anon, authenticated;
revoke execute on function public.admin_plan_label(public.plan_tier, text, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_overview() to service_role;
grant execute on function public.admin_users(text, text, text, text, integer, integer) to service_role;
grant execute on function public.admin_user(uuid) to service_role;
grant execute on function public.admin_sessions(text, integer) to service_role;
grant execute on function public.admin_plan_label(public.plan_tier, text, timestamptz) to service_role;
