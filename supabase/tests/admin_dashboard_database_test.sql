-- Run in an isolated PostgreSQL test database after migrations. Fixtures roll back.
-- Admin dashboard: activity tracking, lifetime counters, reports and privileges.
begin;
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  conn uuid;
  drip uuid := gen_random_uuid();
  r jsonb;
  seen timestamptz;
begin
  insert into auth.users(id, email, raw_app_meta_data, created_at) values
    (a, 'writer@example.com', '{"provider":"google"}', now() - interval '3 days'),
    (b, 'payer@example.com', '{}', now() - interval '1 hour');
  insert into public.profiles(user_id) values (a), (b) on conflict do nothing;
  update public.profiles set plan = 'pro', subscription_status = 'active', subscription_interval = 'year' where user_id = b;

  -- Opening the app marks today active, at most once per five minutes.
  perform public.touch_user_activity(a);
  select last_seen_at into seen from public.profiles where user_id = a;
  if seen is null then raise exception 'touch did not set last_seen_at'; end if;
  perform public.touch_user_activity(a);
  if (select last_seen_at from public.profiles where user_id = a) <> seen then
    raise exception 'touch must not write again within five minutes';
  end if;
  if not exists (select 1 from public.user_activity_days where user_id = a and active and day = (now() at time zone 'utc')::date) then
    raise exception 'today was not marked active';
  end if;

  -- Sessions update lifetime counters and words typed today.
  insert into public.provider_connections(user_id, provider, account_email) values (a, 'google', 'writer@example.com')
  returning id into conn;
  insert into public.drips(id, user_id, connection_id, provider, document_id, text, chunks, word_count, total_chunks,
    duration_seconds, status)
  values (drip, a, conn, 'google', 'doc-1', 'x', '["x"]', 100, 10, 600, 'running');
  update public.drips set chunks_written = 4 where id = drip;
  update public.drips set chunks_written = 10, status = 'completed' where id = drip;
  select to_jsonb(p) into r from public.profiles p where user_id = a;
  if (r->>'sessions_started')::int <> 1 or (r->>'sessions_finished')::int <> 1 or (r->>'words_written_total')::int <> 100 then
    raise exception 'counters wrong: %', r;
  end if;
  if (select words from public.user_activity_days where user_id = a and day = (now() at time zone 'utc')::date) <> 100 then
    raise exception 'words today wrong';
  end if;
  -- Deleting the finished session keeps the lifetime numbers.
  delete from public.drips where id = drip;
  if (select words_written_total from public.profiles where user_id = a) <> 100 then raise exception 'counter lost on delete'; end if;

  -- Reports.
  r := public.admin_overview();
  if (r->'active'->>'today')::int < 1 or (r->'plans'->>'pro_yearly')::int < 1 then raise exception 'overview wrong: %', r; end if;
  if (r->'funnel'->>'finished')::int < 1 or (r->'funnel'->>'connected')::int < 1 then raise exception 'funnel wrong: %', r->'funnel'; end if;
  if jsonb_array_length(r->'series') <> 30 then raise exception 'series should have 30 days'; end if;

  r := public.admin_users('payer@', 'paying');
  if (r->>'total')::int <> 1 or r->'rows'->0->>'label' <> 'pro' then raise exception 'paying filter wrong: %', r; end if;
  r := public.admin_users(null, 'all', 'today');
  if not exists (select 1 from jsonb_array_elements(r->'rows') x where x->>'email' = 'writer@example.com') then
    raise exception 'active today filter missed the writer';
  end if;
  r := public.admin_users(null, 'all', 'never_session');
  if exists (select 1 from jsonb_array_elements(r->'rows') x where x->>'email' = 'writer@example.com') then
    raise exception 'never_session included someone with a session';
  end if;

  r := public.admin_user(a);
  if r->'user'->>'email' <> 'writer@example.com' or jsonb_array_length(r->'connections') <> 1 then
    raise exception 'user detail wrong: %', r;
  end if;
  if r::text like '%"text"%' then raise exception 'user detail must not include document text'; end if;
  if public.admin_user(gen_random_uuid()) is not null then raise exception 'unknown user should be null'; end if;

  -- Nobody but the server can read any of it.
  if has_function_privilege('authenticated', 'public.admin_overview()', 'execute')
    or has_function_privilege('authenticated', 'public.admin_users(text,text,text,text,integer,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.admin_user(uuid)', 'execute')
    or has_function_privilege('anon', 'public.admin_sessions(text,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.touch_user_activity(uuid)', 'execute')
    or has_table_privilege('authenticated', 'public.admins', 'select')
    or has_table_privilege('authenticated', 'public.user_activity_days', 'select') then
    raise exception 'admin data is reachable by signed-in users';
  end if;
  raise notice 'ADMIN DASHBOARD OK';
end $$;
rollback;
