create function competitor.label_top_tracks_daily_by_label(p_run_date date, p_label_keys text[])
returns jsonb
language sql
stable
set search_path to 'competitor', 'public'
as $function$
  with today as (
    select s.isrc, s.streams_cumulative
    from competitor.track_daily_streams_effective_public s
    where s.date = p_run_date and s.streams_cumulative is not null
  ),
  yesterday as (
    select s.isrc, s.streams_cumulative
    from competitor.track_daily_streams_effective_public s
    where s.date = p_run_date - 1 and s.streams_cumulative is not null
  ),
  membership as (
    select distinct p.label_key, m.isrc
    from competitor.playlist_memberships m
    join competitor.playlists p using (playlist_key)
    where p.is_active and p.label_key = any(p_label_keys)
      and m.valid_from <= p_run_date
      and (m.valid_to is null or m.valid_to >= p_run_date)
  ),
  movers as (
    select m.label_key, m.isrc, today.streams_cumulative as total,
           today.streams_cumulative - yesterday.streams_cumulative as daily_delta
    from membership m
    join today using (isrc)
    join yesterday using (isrc)
  ),
  ranked as (
    select movers.*, row_number() over (partition by label_key order by abs(daily_delta) desc, isrc) as position
    from movers
  ),
  top_tracks as (
    select r.label_key, r.isrc, coalesce(t.name, r.isrc) as name,
           t.spotify_album_image_url as album_image_url, t.spotify_artist_names as artist_names,
           t.spotify_artist_ids as artist_ids, r.total, r.daily_delta, r.position
    from ranked r
    join competitor.tracks t using (isrc)
    where r.position <= 12
  )
  select coalesce(jsonb_agg(to_jsonb(t) - 'position' order by t.label_key, t.position), '[]'::jsonb)
  from top_tracks t
$function$;

revoke all on function competitor.label_top_tracks_daily_by_label(date, text[]) from public, anon, authenticated;
grant execute on function competitor.label_top_tracks_daily_by_label(date, text[]) to service_role;

