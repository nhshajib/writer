-- Fix: the API's connections refuse a DELETE without a WHERE clause (pg-safeupdate), so the
-- temporary table in claim_signup_alerts failed on every call and no alert was ever sent.
-- Same behaviour, without the temporary table.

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
  lim integer := greatest(1, least(coalesce(max_rows, 50), 200));
  last_seen timestamptz;
  found_rows integer;
begin
  insert into public.worker_heartbeat (id) values (1) on conflict do nothing;
  select h.signup_alert_at into since from public.worker_heartbeat h where h.id = 1 for update;
  if since is null then
    update public.worker_heartbeat set signup_alert_at = upto where id = 1;
    return;
  end if;
  select max(s.created_at), count(*) into last_seen, found_rows
  from (
    select u.created_at from auth.users u
    where u.created_at > since and u.created_at <= upto
    order by u.created_at
    limit lim
  ) s;
  -- A full batch stops at its newest account; the rest go out on the next call.
  update public.worker_heartbeat
  set signup_alert_at = case when found_rows >= lim then last_seen else upto end
  where id = 1;
  return query
  select u.id, u.email::text, coalesce(u.raw_app_meta_data ->> 'provider', 'email'), u.created_at
  from auth.users u
  where u.created_at > since and u.created_at <= case when found_rows >= lim then last_seen else upto end
  order by u.created_at
  limit lim;
end;
$$;

revoke execute on function public.claim_signup_alerts(integer) from public, anon, authenticated;
grant execute on function public.claim_signup_alerts(integer) to service_role;
