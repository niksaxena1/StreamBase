-- Home "Change by release week" vs Competitors timed out: competitor.release_week_summary takes ~5 s
-- cold and the route paged it 4x (1,000-row pages, each re-running it) under PostgREST's 8 s limit.
-- Precompute the result hourly (pg_cron has no 8 s limit) and serve it in one call.
-- (Function revokes are in the next migration: the MCP refuses revoke/delete in this one.)
create table if not exists competitor.release_week_summary_cache (
  run_date date primary key,
  rows jsonb not null,
  computed_at timestamptz not null default now()
);
alter table competitor.release_week_summary_cache enable row level security;
grant all on competitor.release_week_summary_cache to service_role;

create or replace function competitor.refresh_release_week_summary_cache(p_run_date date default null)
returns date
language plpgsql
set search_path = ''
as $fn$
declare r date;
begin
  r := coalesce(p_run_date, (select max(s.date) from competitor.track_daily_streams s where s.date >= current_date - 14));
  if r is null then return null; end if;
  insert into competitor.release_week_summary_cache (run_date, rows, computed_at)
  select r, coalesce(jsonb_agg(to_jsonb(x) order by x.label_key, x.release_date), '[]'::jsonb), now()
  from competitor.release_week_summary(r) x
  on conflict (run_date) do update set rows = excluded.rows, computed_at = excluded.computed_at;
  return r;
end
$fn$;

-- One call for the route: cached rows when present, otherwise computed live (same shape).
create or replace function competitor.release_week_summary_json(p_run_date date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $fn$
declare j jsonb;
begin
  select c.rows into j from competitor.release_week_summary_cache c where c.run_date = p_run_date;
  if j is not null then return j; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.label_key, x.release_date), '[]'::jsonb) into j
  from competitor.release_week_summary(p_run_date) x;
  return j;
end
$fn$;

grant execute on function competitor.refresh_release_week_summary_cache(date) to service_role;
grant execute on function competitor.release_week_summary_json(date) to service_role;

select cron.schedule('streambase-competitor-release-week-cache', '50 * * * *',
  $$select competitor.refresh_release_week_summary_cache()$$);

select competitor.refresh_release_week_summary_cache();
