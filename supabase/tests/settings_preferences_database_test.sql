-- Run in an isolated PostgreSQL test database after migrations. Fixtures roll back.
-- Settings preferences: new session defaults, keep days and time zone checks.
begin;
do $$
declare owner_id uuid := gen_random_uuid(); conn uuid; a uuid; d timestamptz;
begin
  insert into auth.users(id, email) values(owner_id, 'p@example.com');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform set_config('test.uid', owner_id::text, true);
  -- New defaults
  perform public.set_session_defaults('{"rhythm":"drafting","target":"ask","mistakes":"more","work_window":{"start":"09:00","end":"17:00"}}');
  if (select session_defaults->>'target' from public.profiles where user_id=owner_id)<>'ask' then raise exception 'target not saved'; end if;
  begin perform public.set_session_defaults('{"target":"old"}'); raise exception 'bad target accepted';
  exception when raise_exception then if sqlerrm='bad target accepted' then raise; end if; end;
  begin perform public.set_session_defaults('{"work_window":{"start":"09:00","end":"09:00"}}'); raise exception 'same hours accepted';
  exception when raise_exception then if sqlerrm='same hours accepted' then raise; end if; end;
  begin perform public.set_session_defaults('{"work_window":{"start":"9am","end":"17:00"}}'); raise exception 'bad hour accepted';
  exception when raise_exception then if sqlerrm='bad hour accepted' then raise; end if; end;
  -- Keep days
  insert into public.provider_connections(user_id, provider, account_email) values (owner_id, 'test', 'p@example.com') returning id into conn;
  insert into public.drips(user_id, connection_id, provider, document_id, text, chunks, word_count, total_chunks, duration_seconds, status)
  values (owner_id, conn, 'test', 'doc', 'One.', '["One."]', 1, 1, 60, 'running') returning id into a;
  update public.drips set status='completed', completed_at=now() - interval '1 day' where id=a;
  select delete_after into d from public.drips where id=a;
  if abs(extract(epoch from d - (now() + interval '14 days'))) > 5 then raise exception '15-day default broken: %', d; end if;
  update public.profiles set keep_finished_days = 30 where user_id = owner_id;
  select delete_after into d from public.drips where id=a;
  if abs(extract(epoch from d - (now() + interval '29 days'))) > 5 then raise exception '30 days not applied: %', d; end if;
  update public.profiles set keep_finished_days = 7 where user_id = owner_id;
  select delete_after into d from public.drips where id=a;
  if abs(extract(epoch from d - (now() + interval '6 days'))) > 5 then raise exception '7 days not applied: %', d; end if;
  -- Shortening never deletes sooner than 3 days + 1 hour from now
  update public.drips set completed_at = now() - interval '6 days 12 hours' where id=a;
  update public.profiles set keep_finished_days = 15 where user_id = owner_id;
  update public.profiles set keep_finished_days = 7 where user_id = owner_id;
  select delete_after into d from public.drips where id=a;
  if d < now() + interval '3 days' then raise exception 'warning window skipped: %', d; end if;
  begin update public.profiles set keep_finished_days = 9 where user_id = owner_id; raise exception '9 days accepted';
  exception when check_violation then null; end;
  begin update public.profiles set time_zone = 'Mars/Base' where user_id = owner_id; raise exception 'bad zone accepted';
  exception when check_violation then null; end;
  update public.profiles set time_zone = 'Asia/Dhaka' where user_id = owner_id;
  raise notice 'PREFS OK';
end $$;
rollback;
