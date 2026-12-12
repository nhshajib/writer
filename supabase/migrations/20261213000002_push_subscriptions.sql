-- Browser notifications: one row per device that allowed them.
-- Only the drips function (service role) reads or writes this table.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 2048),
  p256dh text not null check (length(p256dh) between 20 and 200),
  auth text not null check (length(auth) between 8 and 100),
  device text check (device is null or length(device) <= 120),
  created_at timestamptz not null default now(),
  last_sent_at timestamptz
);

comment on table public.push_subscriptions is
  'Web Push subscriptions for browser notifications. Removed when the browser reports them gone.';

create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
