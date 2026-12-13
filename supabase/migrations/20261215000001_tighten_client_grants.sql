-- Defense in depth: browsers never write these tables directly (the Edge Functions do, as
-- service_role), so take away the write grants instead of relying on row security alone.
-- The two direct writes the website makes stay allowed: a person's own profile settings
-- (column-limited UPDATE on profiles) and marking notifications read (UPDATE of read_at).

revoke insert, update, delete, truncate on public.drips from anon, authenticated;
revoke insert, update, delete, truncate on public.drip_events from anon, authenticated;
revoke insert, update, delete, truncate on public.allowed_email_domains from anon, authenticated;
revoke insert, update, delete, truncate on public.test_documents from anon, authenticated;
revoke insert, delete, truncate on public.profiles from anon, authenticated;
revoke insert, delete, truncate on public.notifications from anon, authenticated;

-- Anonymous visitors have no rows to read in any of these.
revoke select on public.drips, public.drip_events, public.notifications, public.profiles, public.test_documents from anon;
