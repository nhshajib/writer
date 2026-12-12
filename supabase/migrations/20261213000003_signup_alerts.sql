-- Sign-up alerts for the site owner: each new account is handed out once,
-- in order, to the scheduler, which emails it to ADMIN_ALERT_EMAIL.

alter table public.worker_heartbeat add column if not exists signup_alert_at timestamptz;

-- New accounts since the last call, oldest first, at most `max_rows`. The first call
-- only starts the clock, so existing accounts are never announced.
create or replace function public.claim_signup_alerts(max_rows integer default 50)
returns table (user_id uuid, email text, provider text, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  since timestamptz;
  -- A short lag, so an account created in a transaction that commits late isn't skipped.
  upto timestamptz := now() - interval '10 seconds';
  last_seen timestamptz;
begin
  insert into public.worker_heartbeat (id) values (1) on conflict do nothing;
  select h.signup_alert_at into since from public.worker_heartbeat h where h.id = 1 for update;
  if since is null then
    update public.worker_heartbeat set signup_alert_at = upto where id = 1;
    return;
  end if;
  create temporary table if not exists pg_temp.signup_batch (
    user_id uuid, email text, provider text, created_at timestamptz
  ) on commit drop;
  delete from pg_temp.signup_batch;
  insert into pg_temp.signup_batch
  select u.id, u.email::text, coalesce(u.raw_app_meta_data ->> 'provider', 'email'), u.created_at
  from auth.users u
  where u.created_at > since and u.created_at <= upto
  order by u.created_at
  limit greatest(1, least(max_rows, 200));
  select max(b.created_at) into last_seen from pg_temp.signup_batch b;
  update public.worker_heartbeat
  set signup_alert_at = case
    when last_seen is null then upto
    when (select count(*) from pg_temp.signup_batch) >= greatest(1, least(max_rows, 200)) then last_seen
    else upto
  end
  where id = 1;
  return query select b.user_id, b.email, b.provider, b.created_at from pg_temp.signup_batch b order by b.created_at;
end;
$$;

-- How many accounts arrived after the given time (for "and N more" in a busy minute).
create or replace function public.count_signups_after(after_time timestamptz)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) from auth.users u where u.created_at > after_time and u.created_at <= now() - interval '10 seconds';
$$;

-- The owner's own account, to send the alert to their devices too.
create or replace function public.user_id_for_email(lookup_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from auth.users u where lower(u.email) = lower(lookup_email) limit 1;
$$;

revoke execute on function public.claim_signup_alerts(integer) from public, anon, authenticated;
revoke execute on function public.count_signups_after(timestamptz) from public, anon, authenticated;
revoke execute on function public.user_id_for_email(text) from public, anon, authenticated;
grant execute on function public.claim_signup_alerts(integer) to service_role;
grant execute on function public.count_signups_after(timestamptz) to service_role;
grant execute on function public.user_id_for_email(text) to service_role;
