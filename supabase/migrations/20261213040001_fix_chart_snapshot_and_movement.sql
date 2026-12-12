-- Replace a chart day atomically so failed entry inserts retain the previous snapshot.
create or replace function charts.replace_chart_snapshot(
  p_chart_key text,
  p_snapshot_date date,
  p_captured_at timestamptz,
  p_entries jsonb
)
returns void
language plpgsql
security definer
set search_path = charts, pg_temp
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_entries) is distinct from 'array' then
    raise exception 'p_entries must be a JSON array';
  end if;

  v_count := jsonb_array_length(p_entries);
  if v_count < 90 then
    raise exception 'chart snapshot must contain at least 90 entries';
  end if;

  insert into charts.snapshots (chart_key, snapshot_date, entry_count, captured_at)
  values (p_chart_key, p_snapshot_date, v_count, p_captured_at)
  on conflict (chart_key, snapshot_date) do update
    set entry_count = excluded.entry_count,
        captured_at = excluded.captured_at;

  delete from charts.entries
  where chart_key = p_chart_key and snapshot_date = p_snapshot_date;

  insert into charts.entries (chart_key, snapshot_date, position, source, source_track_id)
  select p_chart_key, p_snapshot_date, x.position, x.source, x.source_track_id
  from jsonb_to_recordset(p_entries) as x(position smallint, source text, source_track_id bigint);
end;
$$;

revoke all on function charts.replace_chart_snapshot(text, date, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function charts.replace_chart_snapshot(text, date, timestamptz, jsonb) to service_role;

-- Use snapshot dates as observed absences. A track first charted after the comparison
-- snapshot is new for that interval, even if it debuted before the current snapshot.
CREATE OR REPLACE FUNCTION charts.chart_movement(p_chart_key text, p_date date DEFAULT NULL::date, p_compare_days integer DEFAULT 7)
 RETURNS TABLE(snapshot_date date, compare_date date, "position" smallint, source text, source_track_id bigint, name text, mix_name text, artists text[], remixers text[], label_name text, release_date date, bpm integer, musical_key text, camelot text, image_url text, track_url text, isrc text, prev_position smallint, position_change integer, is_new boolean, is_reentry boolean, days_on_chart integer, peak_position smallint, first_charted date)
 LANGUAGE sql
 STABLE
 SET search_path TO 'charts', 'pg_temp'
AS $function$
  with d as (
    select coalesce(p_date, (select max(s.snapshot_date) from charts.snapshots s where s.chart_key = p_chart_key)) as d
  ), c as (
    select (select max(s.snapshot_date) from charts.snapshots s
            where s.chart_key = p_chart_key and s.snapshot_date <= (select d from d) - greatest(p_compare_days, 1)) as c
  ), cur as (
    select e.* from charts.entries e where e.chart_key = p_chart_key and e.snapshot_date = (select d from d)
  ), hist as (
    select e.source, e.source_track_id, count(distinct e.snapshot_date)::int as days_on_chart,
           min(e.position) as peak_position, min(e.snapshot_date) as first_charted
    from charts.entries e
    where e.chart_key = p_chart_key and e.snapshot_date <= (select d from d)
      and (e.source, e.source_track_id) in (select source, source_track_id from cur)
    group by 1, 2
  )
  select cur.snapshot_date, (select c from c), cur.position, cur.source, cur.source_track_id,
         t.name, t.mix_name, t.artists, t.remixers, t.label_name, t.release_date,
         t.bpm, t.musical_key, t.camelot, t.image_url, t.track_url, t.isrc,
         prev.position,
         case when prev.position is null then null else prev.position - cur.position end,
         (select c from c) is not null and h.first_charted > (select c from c),
         prev.position is null and h.first_charted <= (select c from c) and (select c from c) is not null,
         h.days_on_chart, h.peak_position, h.first_charted
  from cur
  join charts.tracks t on t.source = cur.source and t.source_track_id = cur.source_track_id
  join hist h on h.source = cur.source and h.source_track_id = cur.source_track_id
  left join charts.entries prev on prev.chart_key = p_chart_key and prev.snapshot_date = (select c from c)
       and prev.source = cur.source and prev.source_track_id = cur.source_track_id
  order by cur.position;
$function$
;
