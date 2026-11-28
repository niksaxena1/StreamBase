-- Catalog label-scoped artist history. Prerequisites: competitor foundation,
-- 20261011141439_compute_artist_series_on_demand.sql and the subsequent compact /
-- archive reader migrations through 20261012229000. Intentionally unapplied.
-- Public artist readers and the legacy competitor functions remain untouched.
create function competitor.catalog_artist_series_for_label(
  artist_id text,
  label_key text,
  start_date date,
  end_date date
)
returns table(date date, streams_cumulative bigint)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if artist_id is null or btrim(artist_id) = '' or label_key is null or btrim(label_key) = ''
     or start_date is null or end_date is null or start_date > end_date then
    raise exception 'Artist, label and an ordered finite date range are required' using errcode = '22023';
  end if;
  if not isfinite(start_date) or not isfinite(end_date) then
    raise exception 'Finite history bounds are required' using errcode = '22023';
  end if;

  -- Parameter-specific plans, matching catalog_artist_series_fast. Never access
  -- the archive tier from the interactive catalog: floor both readers equally.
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
    artist_isrcs as (
      select array_agg(distinct m.isrc) as arr from memberships m
    ),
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
      where o.isrc = any(a.arr) and o.date between $3 and $4
    ),
    effective as (
      select coalesce(b.date, o.date) as date, coalesce(b.isrc, o.isrc) as isrc,
             coalesce(o.v, b.streams_cumulative) as value
      from base b full join ov o on o.date = b.date and o.isrc = b.isrc
    )
    select e.date::date, sum(e.value)::bigint
    from effective e
    where exists (
      select 1 from memberships m where m.isrc = e.isrc
        and m.valid_from <= e.date and (m.valid_to is null or m.valid_to >= e.date)
    )
    group by e.date order by e.date
  $q$ using artist_id, label_key, greatest(start_date, competitor.stream_compact_from()), end_date;
end;
$function$;

revoke all on function competitor.catalog_artist_series_for_label(text, text, date, date) from public, anon, authenticated;
grant execute on function competitor.catalog_artist_series_for_label(text, text, date, date) to service_role;

comment on function competitor.catalog_artist_series_for_label(text, text, date, date)
is 'Service-only Catalog artist history for a selected label; __all__ explicitly includes all active competitor playlists. Tracks count once per date while a scoped membership is active (inclusive valid_to). Bounded compact-aware base and override readers preserve missing values.';
