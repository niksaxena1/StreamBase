create function competitor.set_snapshot_revenue_encoding()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  new.est_revenue_total := competitor.stream_est_revenue(new.streams_cumulative);
  return new;
end;
$function$;

revoke all on function competitor.set_snapshot_revenue_encoding() from public, anon, authenticated;
grant execute on function competitor.set_snapshot_revenue_encoding() to service_role;

create trigger set_snapshot_revenue_encoding
before insert or update of streams_cumulative, est_revenue_total on competitor.track_daily_streams
for each row execute function competitor.set_snapshot_revenue_encoding();

CREATE OR REPLACE FUNCTION competitor.pack_stream_month(p_month date)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  m date := date_trunc('month', p_month)::date;
  ndays int;
  n bigint;
begin
  if m + interval '1 month' > current_date then
    raise exception 'pack_stream_month: % is not a complete month yet', m;
  end if;
  ndays := extract(day from (m + interval '1 month' - interval '1 day'))::int;
  if exists (select 1 from competitor.track_daily_streams t
             where t.date >= m and t.date < m + interval '1 month' and t.streams_cumulative is null) then
    raise exception 'pack_stream_month: NULL streams_cumulative in %, cannot pack', m;
  end if;
  -- Older writers stored the configurable payout estimate in raw snapshots.
  -- Normalize that derived field to the fixed encoding before checking the packed representation.
  update competitor.track_daily_streams t
     set est_revenue_total = competitor.stream_est_revenue(t.streams_cumulative)
   where t.date >= m and t.date < m + interval '1 month'
     and t.est_revenue_total <> competitor.stream_est_revenue(t.streams_cumulative);
  if exists (select 1 from competitor.track_daily_streams t
             where t.date >= m and t.date < m + interval '1 month'
               and t.est_revenue_total is distinct from competitor.stream_est_revenue(t.streams_cumulative)) then
    raise exception 'pack_stream_month: est_revenue_total is not streams*0.002 in %, cannot omit it', m;
  end if;

  insert into competitor.track_streams_monthly as c (isrc, month, vals)
  select g.isrc, m,
         array(select (select g.vs[i] from generate_subscripts(g.ds, 1) i where g.ds[i] = d)
               from generate_series(1, ndays) d)
  from (
    select t.isrc,
           array_agg(extract(day from t.date)::int) as ds,
           array_agg(t.streams_cumulative) as vs
    from competitor.track_daily_streams t
    where t.date >= m and t.date < m + interval '1 month'
    group by t.isrc
  ) g
  on conflict (isrc, month) do update set vals = excluded.vals, packed_at = now();
  get diagnostics n = row_count;
  return n;
end;
$function$
;

