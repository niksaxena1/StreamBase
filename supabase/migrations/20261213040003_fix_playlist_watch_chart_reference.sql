-- Pick the reference chart snapshot from headers, then join its positions on
-- that exact date so a track absent on the snapshot remains absent.
create or replace function playlist_watch.track_watch_chart_positions(p_slug text)
returns table (
  spotify_track_id text,
  chart_key text,
  chart_name text,
  latest_chart_date date,
  "position" integer,
  position_ref_friday integer,
  ref_friday date,
  best_position integer,
  days_on_chart integer,
  first_chart_date date
)
language sql
stable
security definer
set search_path = playlist_watch, charts, pg_temp
as $$
  with pl as (select spotify_playlist_id from playlist_watch.track_watch_playlists where slug = p_slug),
  up as (
    select m.spotify_track_id, upper(t.isrc) isrc
    from playlist_watch.track_watch_memberships m join pl using (spotify_playlist_id)
    join playlist_watch.track_watch_tracks t using (spotify_track_id)
  ),
  latest as (
    select s.chart_key, max(s.snapshot_date) d from charts.snapshots s
    join charts.charts c using (chart_key) where c.is_active group by s.chart_key
  ),
  ref as (
    select chart_key, d,
      (d - ((extract(isodow from d)::int - 5 + 7) % 7 + case when extract(isodow from d)::int = 5 then 7 else 0 end))::date fri
    from latest
  ),
  ref_snapshot as (
    select r.chart_key, max(s.snapshot_date) snapshot_date
    from ref r left join charts.snapshots s on s.chart_key = r.chart_key and s.snapshot_date <= r.fri
    group by r.chart_key
  ),
  hist as (
    select distinct up.spotify_track_id, e.chart_key, e.source, e.source_track_id, e.snapshot_date, e.position
    from charts.entries e
    join charts.tracks ct on ct.source = e.source and ct.source_track_id = e.source_track_id
    left join playlist_watch.track_watch_isrc_map mp on mp.isrc = upper(ct.isrc)
    join up on up.isrc = upper(ct.isrc) or up.spotify_track_id = mp.spotify_track_id
    join ref on ref.chart_key = e.chart_key
    where e.snapshot_date > ref.d - 60
  )
  select h.spotify_track_id, h.chart_key, c.display_name, r.d,
    max(h.position) filter (where h.snapshot_date = r.d),
    max(re.position),
    r.fri,
    min(h.position), count(distinct h.snapshot_date)::int, min(h.snapshot_date)
  from hist h
  join ref r using (chart_key)
  join charts.charts c using (chart_key)
  left join ref_snapshot rs using (chart_key)
  left join charts.entries re on re.chart_key = h.chart_key
    and re.snapshot_date = rs.snapshot_date
    and re.source = h.source and re.source_track_id = h.source_track_id
  group by h.spotify_track_id, h.chart_key, c.display_name, r.d, r.fri;
$$;

revoke all on function playlist_watch.track_watch_chart_positions(text) from public, anon, authenticated;
grant execute on function playlist_watch.track_watch_chart_positions(text) to service_role;
