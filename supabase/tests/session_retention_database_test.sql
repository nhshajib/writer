-- Session retention rules, run against a database with the retention migration applied.
begin;
insert into auth.users(id, email) values ('00000000-0000-4000-8000-0000000000d1', 'keep@example.com');

do $$
declare
  conn uuid;
  a uuid; b uuid;
  d timestamptz;
begin
  select id into conn from public.provider_connections limit 1;
  if conn is null then
    insert into public.provider_connections(user_id, provider, account_email)
    values ('00000000-0000-4000-8000-0000000000d1', 'test', 'keep@example.com') returning id into conn;
  end if;

  insert into public.drips(user_id, connection_id, provider, document_id, text, chunks, word_count, total_chunks,
                           interval_seconds, duration_seconds, status)
  values ('00000000-0000-4000-8000-0000000000d1', conn, 'test', 'doc-a', 'One two.', '["One two."]', 2, 1, 60, 60, 'running')
  returning id into a;
  if (select delete_after from public.drips where id = a) is not null then
    raise exception 'an active session must not have a deletion date';
  end if;

  -- Finishing sets the date 15 days after completion.
  update public.drips set status = 'completed', completed_at = now() - interval '2 days' where id = a;
  select delete_after into d from public.drips where id = a;
  if d is null or abs(extract(epoch from d - (now() + interval '13 days'))) > 5 then
    raise exception 'finished session should be deleted 15 days after it finished, got %', d;
  end if;

  -- Later edits keep the date (and an extension).
  update public.drips set delete_after = d + interval '30 days', keep_extended_at = now() where id = a;
  update public.drips set document_title = 'Renamed' where id = a;
  if (select keep_extended_at from public.drips where id = a) is null then
    raise exception 'an unrelated update cleared the extension';
  end if;

  -- A canceled session without completed_at counts from now.
  insert into public.drips(user_id, connection_id, provider, document_id, text, chunks, word_count, total_chunks,
                           interval_seconds, duration_seconds, status)
  values ('00000000-0000-4000-8000-0000000000d1', conn, 'test', 'doc-b', 'One two.', '["One two."]', 2, 1, 60, 60, 'canceled')
  returning id into b;
  select delete_after into d from public.drips where id = b;
  if d is null or abs(extract(epoch from d - (now() + interval '15 days'))) > 5 then
    raise exception 'canceled session should be deleted 15 days from now, got %', d;
  end if;

  -- The warning notification kind is allowed.
  insert into public.notifications(user_id, drip_id, kind, title, body)
  values ('00000000-0000-4000-8000-0000000000d1', b, 'drip_expiring', 't', 'b');

  -- Deleting the session takes its notifications with it.
  delete from public.drips where id = b;
  if exists (select 1 from public.notifications where drip_id = b) then
    raise exception 'notifications should be deleted with the session';
  end if;
end $$;
rollback;
