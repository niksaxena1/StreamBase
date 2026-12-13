-- An artist's daily streams are the day-over-day change of the artist total, so a track that joins (or leaves)
-- tracking with its lifetime count used to read as one day's gain (or loss). These functions report how much of each
-- day's change came from tracks that were not measured on both days; readers subtract it. Totals stay as they are.
-- See docs/COMPACT-STREAM-STORAGE.md.

-- Sparse: one row per track and day, only where the track was not measured on both that day and the day before.
-- Covers everything up to and including the first non-archived day; newer days are computed on read.
create table if not exists public.track_series_breaks (
  isrc text not null,
  date date not null,
  delta bigint not null,
  primary key (isrc, date)
);
alter table public.track_series_breaks enable row level security;
revoke all on public.track_series_breaks from public, anon, authenticated;
grant select, insert, update, delete on public.track_series_breaks to service_role;

create or replace function public.refresh_track_series_breaks()
returns integer
language plpgsql
set search_path to 'public', 'pg_temp'
set statement_timeout to '600s'
as $function$
declare
  cf date := public.stream_compact_from();
  n integer;
begin
  if cf is null then return 0; end if;
  delete from public.track_series_breaks;
  insert into public.track_series_breaks (isrc, date, delta)
  with pts as (
    select c.isrc, c.date, c.streams_cumulative as v
    from public.stream_cold_range(date '2000-01-01', cf - 1, (select array_agg(t.isrc) from public.tracks t)) c
    where c.streams_cumulative is not null
  ),
  runs as (
    select p.isrc, p.date, p.v,
           lag(p.date) over w as prev_date, lag(p.v) over w as prev_v, lead(p.date) over w as next_date
    from pts p
    window w as (partition by p.isrc order by p.date)
  ),
  boundary as (
    select coalesce(b.isrc, o.isrc) as isrc, coalesce(o.streams_cumulative_override, b.streams_cumulative) as v
    from public.track_daily_streams_range(cf, cf) b
    full join (
      select x.isrc, x.streams_cumulative_override
      from public.track_daily_stream_overrides_all x where x.date = cf
    ) o on o.isrc = b.isrc
  ),
  last_cold as (
    select distinct on (p.isrc) p.isrc, p.date, p.v
    from pts p where p.date >= cf - 8
    order by p.isrc, p.date desc
  ),
  deltas as (
    -- The archived artist totals carry a missing track forward for 7 days. A track that returns within that time
    -- adds its catch-up, a later return or a first appearance adds its whole count.
    select r.isrc, r.date,
           case when r.prev_date is null or r.date - r.prev_date > 8 then r.v else r.v - r.prev_v end as delta
    from runs r
    where r.prev_date is null or r.date - r.prev_date > 1
    union all
    -- Carried for 7 days, then gone.
    select r.isrc, r.date + 8, -r.v
    from runs r
    where r.date + 8 < cf and (r.next_date is null or r.next_date > r.date + 8)
    union all
    -- First non-archived day: newer totals do not carry missing tracks forward.
    select coalesce(b.isrc, l.isrc), cf, coalesce(b.v, 0) - coalesce(l.v, 0)
    from (select * from boundary where v is not null) b
    full join last_cold l on l.isrc = b.isrc
    where b.isrc is null or l.date is distinct from cf - 1
  )
  select d.isrc, d.date, sum(d.delta)::bigint
  from deltas d
  group by d.isrc, d.date
  having sum(d.delta) <> 0;
  get diagnostics n = row_count;
  return n;
end $function$;
revoke all on function public.refresh_track_series_breaks() from public, anon, authenticated;
grant execute on function public.refresh_track_series_breaks() to service_role;

create or replace function public.catalog_artist_series_breaks(artist_id text, start_date date, end_date date)
returns table(date date, delta bigint)
language plpgsql
stable
set search_path to ''
as $function$
declare
  cf date := public.stream_compact_from();
  live_from date;
  arr text[];
begin
  if artist_id is null or start_date is null or end_date is null or start_date > end_date
     or not isfinite(start_date) or not isfinite(end_date) then
    raise exception 'Artist and an ordered finite date range are required' using errcode = '22023';
  end if;
  select array_agg(t.isrc) into arr from public.tracks t where t.spotify_artist_ids @> array[artist_id]::text[];
  if arr is null then return; end if;
  -- The day before the first computed day is needed to know whether a track was measured then.
  live_from := greatest(start_date - 1, cf, date '1900-01-01');

  return query execute $q$
    with base as (
      select b.date, b.isrc, b.streams_cumulative
      from public.track_daily_streams_range_isrcs($3, $2, $4) b
      where $3 <= $2
    ),
    ov as (
      select o.date, o.isrc, o.streams_cumulative_override as v
      from public.track_daily_stream_overrides_all o
      where o.isrc = any ($4) and o.date between $3 and $2
    ),
    runs as (
      select e.isrc, e.date, e.v, lag(e.date) over w as prev_date, lead(e.date) over w as next_date
      from (
        select coalesce(b.date, o.date) as date, coalesce(b.isrc, o.isrc) as isrc,
               coalesce(o.v, b.streams_cumulative) as v
        from base b full join ov o on o.date = b.date and o.isrc = b.isrc
      ) e
      where e.v is not null
      window w as (partition by e.isrc order by e.date)
    ),
    deltas as (
      select s.date, s.delta
      from public.track_series_breaks s
      where s.isrc = any ($4) and s.date between $1 and least($2, $5)
      union all
      select r.date, r.v from runs r
      where r.date > $3 and r.prev_date is distinct from r.date - 1
      union all
      select r.date + 1, -r.v from runs r
      where r.date < $2 and r.next_date is distinct from r.date + 1
    )
    select d.date::date, sum(d.delta)::bigint
    from deltas d
    where d.date between $1 and $2
    group by d.date
    having sum(d.delta) <> 0
    order by d.date
  $q$ using start_date, end_date, live_from, arr, coalesce(cf, date '1900-01-01');
end $function$;
revoke all on function public.catalog_artist_series_breaks(text, date, date) from public, anon, authenticated;
grant execute on function public.catalog_artist_series_breaks(text, date, date) to service_role;

-- Competitor totals only count a track while it is on one of the label's active playlists.
create or replace function competitor.catalog_artist_series_breaks_for_label(
  artist_id text, label_key text, start_date date, end_date date)
returns table(date date, delta bigint)
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  first_day date;
begin
  if artist_id is null or btrim(artist_id) = '' or label_key is null or btrim(label_key) = ''
     or start_date is null or end_date is null or start_date > end_date
     or not isfinite(start_date) or not isfinite(end_date) then
    raise exception 'Artist, label and an ordered finite date range are required' using errcode = '22023';
  end if;
  first_day := greatest(start_date - 1, competitor.stream_compact_from());

  return query execute $q$
    with memberships as materialized (
      select m.isrc, m.valid_from, m.valid_to
      from competitor.tracks t
      join competitor.playlist_memberships m on m.isrc = t.isrc
      join competitor.playlists p on p.playlist_key = m.playlist_key
      where t.spotify_artist_ids @> array[$1]::text[]
        and p.is_active
        and ($2 = '__all__' or p.label_key = $2)
        and m.valid_from <= $4
        and (m.valid_to is null or m.valid_to >= $3)
    ),
    artist_isrcs as (select array_agg(distinct m.isrc) as arr from memberships m),
    base as (
      select b.date, b.isrc, b.streams_cumulative
      from artist_isrcs a
      cross join lateral competitor.track_daily_streams_range_isrcs($3, $4, a.arr) b
      where cardinality(a.arr) > 0
    ),
    ov as (
      select o.date, o.isrc, o.streams_cumulative_override as v
      from competitor.track_daily_stream_overrides_all o
      cross join artist_isrcs a
      where o.isrc = any (a.arr) and o.date between $3 and $4
    ),
    runs as (
      select e.isrc, e.date, e.v, lag(e.date) over w as prev_date, lead(e.date) over w as next_date
      from (
        select coalesce(b.date, o.date)::date as date, coalesce(b.isrc, o.isrc) as isrc,
               coalesce(o.v, b.streams_cumulative) as v
        from base b full join ov o on o.date = b.date and o.isrc = b.isrc
      ) e
      where e.v is not null and exists (
        select 1 from memberships m where m.isrc = e.isrc
          and m.valid_from <= e.date and (m.valid_to is null or m.valid_to >= e.date)
      )
      window w as (partition by e.isrc order by e.date)
    )
    select d.date, sum(d.delta)::bigint
    from (
      select r.date, r.v as delta from runs r where r.date > $3 and r.prev_date is distinct from r.date - 1
      union all
      select r.date + 1, -r.v from runs r where r.date < $4 and r.next_date is distinct from r.date + 1
    ) d
    group by d.date
    having sum(d.delta) <> 0
    order by d.date
  $q$ using artist_id, label_key, first_day, end_date;
end $function$;
revoke all on function competitor.catalog_artist_series_breaks_for_label(text, text, date, date) from public, anon, authenticated;
grant execute on function competitor.catalog_artist_series_breaks_for_label(text, text, date, date) to service_role;

-- Archived history only changes when its boundary or its corrections do, so the breaks follow the artist rebuild.
create or replace function public.refresh_catalog_artist_monthly(p_run_date date)
returns integer
language plpgsql
set search_path to 'public', 'pg_temp'
set statement_timeout to '600s'
as $function$
declare st public.catalog_artist_monthly_state%rowtype; v text; cv text; cf date; n integer := 0;
begin
  select * into st from public.catalog_artist_monthly_state where singleton;
  if not found then return 0; end if;
  v := public.spotibase_override_version();
  cf := public.stream_compact_from();
  cv := public.catalog_cold_override_version(cf);
  if cf is distinct from st.compact_from or cv is distinct from st.cold_override_version then
    perform public.refresh_track_series_breaks();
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
end $function$;

select public.refresh_track_series_breaks();
