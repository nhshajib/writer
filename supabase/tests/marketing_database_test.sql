-- Marketing consent rules, run against a database with the marketing migration applied.
-- Fixture: an adult, a minor and an adult without a confirmed age.
begin;
insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'adult@example.com'),
  ('00000000-0000-4000-8000-0000000000b2', 'minor@example.com'),
  ('00000000-0000-4000-8000-0000000000c3', 'unknown@example.com');
insert into public.profiles(user_id, age_confirmed_at, birth_year, birth_month) values
  ('00000000-0000-4000-8000-0000000000a1', now(), extract(year from now())::int - 30, 1),
  ('00000000-0000-4000-8000-0000000000b2', now(), extract(year from now())::int - 15, 1),
  ('00000000-0000-4000-8000-0000000000c3', null, null, null);

do $$
declare n int; ok boolean;
begin
  -- Off by default.
  select count(*) into n from public.profiles where marketing_opt_in;
  if n <> 0 then raise exception 'consent must default to off'; end if;

  -- An adult can opt in; the change is logged and queued for the Resend sync.
  perform set_config('test.uid', '00000000-0000-4000-8000-0000000000a1', true);
  perform public.set_marketing_consent(true, 'signup');
  select marketing_opt_in into ok from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1';
  if not ok then raise exception 'adult opt-in failed'; end if;
  select count(*) into n from public.marketing_consent_events where user_id = '00000000-0000-4000-8000-0000000000a1' and opted_in and source = 'signup';
  if n <> 1 then raise exception 'opt-in not logged'; end if;
  if (select marketing_updated_at from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1') is null then
    raise exception 'opt-in not queued for sync';
  end if;

  -- A minor and someone without a confirmed age are refused.
  begin
    perform set_config('test.uid', '00000000-0000-4000-8000-0000000000b2', true);
    perform public.set_marketing_consent(true, 'settings');
    raise exception 'minor opt-in was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform set_config('test.uid', '00000000-0000-4000-8000-0000000000c3', true);
    perform public.set_marketing_consent(true, 'settings');
    raise exception 'unconfirmed-age opt-in was allowed';
  exception when insufficient_privilege then null;
  end;
  -- Only sign-up and Settings may be claimed by the person themselves.
  begin
    perform set_config('test.uid', '00000000-0000-4000-8000-0000000000a1', true);
    perform public.set_marketing_consent(false, 'one_click');
    raise exception 'a forged source was accepted';
  exception when raise_exception then
    if sqlerrm = 'a forged source was accepted' then raise; end if;
  end;

  -- A Day Pass that ended in the last 2 days queues one email; claiming twice doesn't resend.
  update public.profiles set day_pass_expires_at = now() - interval '1 hour' where user_id = '00000000-0000-4000-8000-0000000000a1';
  update public.profiles set day_pass_expires_at = now() - interval '1 hour' where user_id = '00000000-0000-4000-8000-0000000000b2';
  select count(*) into n from public.claim_marketing_emails(10);
  if n <> 1 then raise exception 'expected one Day Pass email, got %', n; end if;
  select count(*) into n from public.claim_marketing_emails(10);
  if n <> 0 then raise exception 'a claimed email was claimed again'; end if;

  -- Pro ending queues an email for the opted-in adult only.
  update public.profiles set subscription_status = 'active';
  update public.profiles set subscription_status = 'canceled';
  select count(*) into n from public.marketing_emails where kind = 'pro_ended';
  if n <> 1 then raise exception 'expected one Pro-ended email, got %', n; end if;

  -- Unsubscribing wins over anything already queued.
  update public.marketing_emails set claimed_at = null, sent_at = null;
  perform public.apply_marketing_consent('00000000-0000-4000-8000-0000000000a1', false, 'one_click');
  select count(*) into n from public.claim_marketing_emails(10);
  if n <> 0 then raise exception 'an unsubscribed person was still emailed'; end if;
  select count(*) into n from public.marketing_consent_events where source = 'one_click' and not opted_in;
  if n <> 1 then raise exception 'unsubscribe not logged'; end if;

  -- A corrected birth date under 18 withdraws consent.
  perform public.apply_marketing_consent('00000000-0000-4000-8000-0000000000a1', true, 'settings');
  update public.profiles set birth_year = extract(year from now())::int - 12 where user_id = '00000000-0000-4000-8000-0000000000a1';
  select marketing_opt_in into ok from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1';
  if ok then raise exception 'consent kept after the age dropped under 18'; end if;

  -- Signed-in users cannot call the service-only functions.
  if has_function_privilege('authenticated', 'public.claim_marketing_emails(integer)', 'execute')
    or has_function_privilege('authenticated', 'public.apply_marketing_consent(uuid, boolean, text)', 'execute')
    or has_function_privilege('anon', 'public.set_marketing_consent(boolean, text)', 'execute')
    or has_table_privilege('authenticated', 'public.marketing_consent_events', 'select') then
    raise exception 'marketing functions or logs are exposed';
  end if;
end $$;
rollback;
