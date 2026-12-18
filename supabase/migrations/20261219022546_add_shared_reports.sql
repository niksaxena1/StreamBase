-- Reports that an admin can open in /reports and share by a secret link (/share/report/<token>).
-- Payloads can hold revenue, so the table is reachable only through the service role:
-- no grants to anon or authenticated (public sign-up is open).
create table if not exists public.shared_reports (
  slug text primary key check (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  kind text not null,
  title text not null,
  payload jsonb not null,
  share_token text not null unique
    default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  share_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.shared_reports is
  'Admin reports (payload jsonb by kind). Read only server-side with the service role; shared by share_token when share_enabled.';

alter table public.shared_reports enable row level security;
revoke all on public.shared_reports from anon, authenticated;
grant all on public.shared_reports to service_role;
