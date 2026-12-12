create or replace function charts.track_chart_history_until(
  p_chart_key text,
  p_source text,
  p_source_track_id bigint,
  p_days integer,
  p_end_date date
)
returns table(snapshot_date date, "position" smallint)
language sql
stable
set search_path to 'charts', 'pg_temp'
as $function$
  select e.snapshot_date, e.position
  from charts.entries e
  where e.chart_key = p_chart_key
    and e.source = p_source
    and e.source_track_id = p_source_track_id
    and e.snapshot_date > p_end_date - greatest(p_days, 1)
    and e.snapshot_date <= p_end_date
  order by e.snapshot_date;
$function$;

revoke all on function charts.track_chart_history_until(text, text, bigint, integer, date) from public, anon;
grant execute on function charts.track_chart_history_until(text, text, bigint, integer, date) to service_role;
