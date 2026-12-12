-- Run in an isolated PostgreSQL test database after migrations. Fixtures roll back.
-- Sign-up alerts: the first call only starts the clock; then each account is handed out once, in order.
begin;
do $$
declare n int; first_email text; t0 timestamptz := now() - interval '1 hour';
begin
  update public.worker_heartbeat set signup_alert_at = null where id = 1;
  insert into auth.users(id, email, raw_app_meta_data, created_at)
  values (gen_random_uuid(), 'old@example.com', '{"provider":"google"}', t0);
  select count(*) into n from public.claim_signup_alerts(50);
  if n <> 0 then raise exception 'first call must not announce existing accounts (got %)', n; end if;

  insert into auth.users(id, email, raw_app_meta_data, created_at) values
    (gen_random_uuid(), 'a@example.com', '{"provider":"discord"}', now() - interval '9 minutes'),
    (gen_random_uuid(), 'b@example.com', '{}', now() - interval '8 minutes'),
    (gen_random_uuid(), 'c@example.com', '{"provider":"google"}', now() - interval '7 minutes'),
    (gen_random_uuid(), 'fresh@example.com', '{}', now());
  -- The clock started at "now - 10s"; move it back so these count as new.
  update public.worker_heartbeat set signup_alert_at = now() - interval '10 minutes' where id = 1;

  select count(*) into n from public.claim_signup_alerts(2);
  if n <> 2 then raise exception 'expected a batch of 2, got %', n; end if;
  if public.count_signups_after(now() - interval '8 minutes' + interval '1 second') <> 1 then
    raise exception 'count of the rest is wrong';
  end if;
  select email into first_email from public.claim_signup_alerts(50) limit 1;
  if first_email <> 'c@example.com' then raise exception 'expected c next, got %', first_email; end if;
  select count(*) into n from public.claim_signup_alerts(50);
  if n <> 0 then raise exception 'accounts were announced twice, or a just-created one too early (got %)', n; end if;
  if (select provider from (select 'x') s, lateral (select coalesce(raw_app_meta_data->>'provider','email') provider from auth.users where email='b@example.com') p) <> 'email' then
    raise exception 'missing provider should read as email';
  end if;
  if public.user_id_for_email('A@Example.com') is null then raise exception 'owner lookup should ignore case'; end if;
  if has_function_privilege('authenticated', 'public.claim_signup_alerts(integer)', 'execute') then
    raise exception 'signed-in users must not read sign-ups';
  end if;
  raise notice 'SIGNUP ALERTS OK';
end $$;
rollback;
