alter table public.catalog_artist_monthly_state add column cold_override_version text;

CREATE OR REPLACE FUNCTION public.stream_cold_copy_month(p_month date)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_end date := (v_month + interval '1 month')::date;
  v_streams bigint;
  v_overrides bigint;
  v_expected_streams bigint;
  v_expected_overrides bigint;
  n bigint;
begin
  select streams_rows, overrides_rows into strict v_expected_streams, v_expected_overrides
  from ops.stream_archive_months where universe = 'own' and month = v_month;

  -- Read the verified export that finalize will use, without transient DB overrides.
  with source as materialized (
    select ops.iso_date(d) - v_month as slot, isrc, kind, v::bigint as value
    from stream_archive.own_rows
    where ops.iso_date(d) >= v_month and ops.iso_date(d) < v_end
  ), points as (
    select isrc || '' as isrc, slot,
           coalesce(max(value) filter (where kind = 'o'), max(value) filter (where kind = 's')) as value
    from source
    group by isrc || '', slot
  ), tracks as materialized (
    select isrc, jsonb_object_agg(slot, value) as slots
    from points
    group by isrc
  ), removed as (
    delete from public.track_streams_monthly_cold c
    where c.month = v_month and not exists (select 1 from tracks t where t.isrc = c.isrc)
  ), copied as (
    insert into public.track_streams_monthly_cold (isrc, month, vals)
    select t.isrc, v_month, array(
      select (t.slots ->> d.slot::text)::bigint
      from generate_series(0, v_end - v_month - 1) d(slot)
      order by d.slot
    )
    from tracks t
    on conflict (isrc, month) do update set vals = excluded.vals, packed_at = now()
    returning 1
  )
  select (select count(*) from copied),
         count(*) filter (where kind = 's'), count(*) filter (where kind = 'o')
  into n, v_streams, v_overrides
  from source;

  if v_streams = 0 or v_streams <> v_expected_streams or v_overrides <> v_expected_overrides then
    raise exception 'Incomplete own archive serving copy for %', v_month;
  end if;
  if v_month < public.stream_compact_from() then
    update public.catalog_artist_monthly_state set cold_override_version = null where singleton;
  end if;
  return n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.stream_cold_range(p_start date, p_end date, p_isrcs text[])
 RETURNS TABLE(date date, isrc text, streams_cumulative bigint)
 LANGUAGE sql
 STABLE
AS $function$
  with archive as (
    select (m.month + (u.d - 1)::int) as date, m.isrc, u.v as streams_cumulative
    from public.track_streams_monthly_cold m
    cross join lateral unnest(m.vals) with ordinality as u(v, d)
    where m.month >= date_trunc('month', p_start)::date
      and m.month <= p_end
      and m.month < public.stream_compact_from()
      and m.isrc = any (p_isrcs)
      and u.v is not null
      and (m.month + (u.d - 1)::int) between p_start and p_end
  ), overrides as (
    select o.date, o.isrc, o.streams_cumulative_override
    from public.track_daily_stream_overrides o
    where o.date between p_start and p_end
      and o.date < public.stream_compact_from()
      and o.isrc = any (p_isrcs)
  )
  select coalesce(o.date, a.date), coalesce(o.isrc, a.isrc),
         coalesce(o.streams_cumulative_override, a.streams_cumulative)
  from archive a
  full join overrides o using (date, isrc)
$function$;

create function public.catalog_cold_override_version(p_cutoff date)
returns text
language sql
stable
set search_path = ''
as $function$
  select md5(coalesce(string_agg(jsonb_build_array(o.date, o.isrc, o.streams_cumulative_override)::text,
                                 chr(10) order by o.id), ''))
  from public.track_daily_stream_overrides o
  where o.date < p_cutoff
$function$;
revoke all on function public.catalog_cold_override_version(date) from public, anon, authenticated;
grant execute on function public.catalog_cold_override_version(date) to service_role;


CREATE OR REPLACE FUNCTION public.catalog_artist_monthly_refresh_cold(p_artists text[] DEFAULT NULL::text[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '600s'
AS $function$
declare cf date := public.stream_compact_from(); n integer;
begin
  if cf is null then return 0; end if;
  create temp table _cam_pts on commit drop as
    select x.artist, c.date, c.isrc, c.streams_cumulative as v
    from (
      select a.artist, array_agg(distinct t.isrc) as arr
      from public.tracks t cross join lateral unnest(t.spotify_artist_ids) as a(artist)
      where p_artists is null or a.artist = any (p_artists)
      group by a.artist
    ) x
    cross join lateral public.stream_cold_range(date '2000-01-01', cf - 1, x.arr) c;
  create index on _cam_pts (artist, isrc, date);
  analyze _cam_pts;
  create temp table _cam_out_c on commit drop as
    with dates as (select distinct p.artist, p.date from _cam_pts p),
    firsts as (select p.artist, p.isrc, min(p.date) as f from _cam_pts p group by p.artist, p.isrc),
    grid as (
      select d.artist, d.date, f.isrc, p.v
      from dates d
      join firsts f on f.artist = d.artist and d.date >= f.f
      left join _cam_pts p on p.artist = d.artist and p.isrc = f.isrc and p.date = d.date
    ),
    g1 as (select g.*, count(g.v) over (partition by g.artist, g.isrc order by g.date) as grp from grid g),
    g2 as (
      select g1.artist, g1.date, g1.isrc,
             coalesce(g1.v, max(g1.v) over (partition by g1.artist, g1.isrc, g1.grp)) as fv,
             g1.date - min(g1.date) over (partition by g1.artist, g1.isrc, g1.grp) as lag_days
      from g1
    )
    select g2.artist, g2.date, sum(g2.fv)::bigint as v
    from g2 where g2.fv is not null and g2.lag_days <= 7
    group by g2.artist, g2.date;
  with populated_months as (
    select distinct artist, date_trunc('month', date)::date as month from _cam_out_c
  )
  delete from public.catalog_artist_monthly m
  where m.month < cf and (p_artists is null or m.artist_id = any (p_artists))
    and not exists (
      select 1 from populated_months p where p.artist = m.artist_id and p.month = m.month
    );
  n := public._catalog_artist_monthly_store('_cam_out_c');
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.catalog_artist_series_precomputed(p_artist text, p_start date, p_end date)
 RETURNS TABLE(date date, streams_cumulative bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select (m.month + (u.d - 1)::int) as date, u.v as streams_cumulative
  from public.catalog_artist_monthly m
  cross join lateral unnest(m.vals) with ordinality as u(v, d)
  where m.artist_id = p_artist
    and m.month >= date_trunc('month', p_start)::date
    and m.month <= p_end
    -- Fall back for the whole range if any requested cold rows could be stale.
    and (p_start >= public.stream_compact_from() or exists (
      select 1
      from public.catalog_artist_monthly_state st
      where st.singleton and st.compact_from = public.stream_compact_from()
        and st.cold_override_version = public.catalog_cold_override_version(st.compact_from)
    ))
    and u.v is not null
    and (m.month + (u.d - 1)::int) between p_start and p_end
  order by 1
$function$
;

CREATE OR REPLACE FUNCTION public.refresh_catalog_artist_monthly(p_run_date date)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '600s'
AS $function$
declare st public.catalog_artist_monthly_state%rowtype; v text; cv text; cf date; n integer := 0;
begin
  select * into st from public.catalog_artist_monthly_state where singleton;
  if not found then return 0; end if;
  v := public.spotibase_override_version();
  cf := public.stream_compact_from();
  cv := public.catalog_cold_override_version(cf);
  if cf is distinct from st.compact_from or cv is distinct from st.cold_override_version then
    n := n + public.catalog_artist_monthly_refresh_cold(null);
  end if;
  if v is distinct from st.override_version or cf is distinct from st.compact_from then
    n := n + public.catalog_artist_monthly_refresh_hot(date '2000-01-01', p_run_date, null);
  else
    n := n + public.catalog_artist_monthly_refresh_hot((p_run_date - 40), p_run_date, null);
  end if;
  update public.catalog_artist_monthly_state
     set override_version = v, cold_override_version = cv, compact_from = cf, refreshed_at = now() where singleton;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.catalog_artist_monthly_rebuild(p_artists text[] DEFAULT NULL::text[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '600s'
AS $function$
declare n integer := 0; cf date := public.stream_compact_from();
  cv text := public.catalog_cold_override_version(cf);
begin
  n := n + public.catalog_artist_monthly_refresh_cold(p_artists);
  n := n + public.catalog_artist_monthly_refresh_hot(date '2000-01-01', current_date, p_artists);
  if p_artists is null then
    insert into public.catalog_artist_monthly_state (singleton, override_version, compact_from, cold_override_version, refreshed_at)
    values (true, public.spotibase_override_version(), cf, cv, now())
    on conflict (singleton) do update set override_version = excluded.override_version,
      compact_from = excluded.compact_from, cold_override_version = excluded.cold_override_version, refreshed_at = excluded.refreshed_at;
  end if;
  return n;
end $function$
;

do $migration$
declare
  def text := pg_get_functiondef('ops.archive_run_job(bigint)'::regprocedure);
  old text := $old$      execute 'select ops.archive_finalize_month($1, $2)' into v_res using j.universe, j.month;$old$;
  new text := $new$      if j.universe = 'own' then
        perform public.stream_cold_copy_month(j.month);
      end if;
      execute 'select ops.archive_finalize_month($1, $2)' into v_res using j.universe, j.month;$new$;
begin
  if strpos(def, old) = 0 then
    raise exception 'Expected archive finalize job was not found';
  end if;
  execute replace(def, old, new);
end
$migration$;

-- Repair earlier serving copies from the archived exports before exposing the new reader.
do $backfill$
declare
  v_month date;
begin
  for v_month in
    select month from ops.stream_archive_months
    where universe = 'own' and finalized_at is not null and overrides_rows > 0
    order by month
  loop
    perform public.stream_cold_copy_month(v_month);
  end loop;
end
$backfill$;
