CREATE OR REPLACE FUNCTION public.catalog_artist_top_tracks_total(artist_id text, run_date date, limit_rows integer DEFAULT 25)
 RETURNS TABLE(isrc text, name text, album_image_url text, total bigint, daily bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH artist_tracks AS (
    SELECT
      t.isrc,
      COALESCE(t.name, t.isrc)::text AS name,
      t.spotify_album_image_url::text AS album_image_url
    FROM public.tracks t
    WHERE t.spotify_artist_ids @> ARRAY[artist_id]::text[]
  ),
  today AS (
    SELECT s.isrc, s.streams_cumulative::bigint AS streams_cumulative
    FROM public.track_daily_streams_effective_public s
    WHERE s.date = run_date
  ),
  prev AS (
    SELECT s.isrc, s.streams_cumulative::bigint AS streams_cumulative
    FROM public.track_daily_streams_effective_public s
    WHERE s.date = (run_date - INTERVAL '1 day')::date
  )
  SELECT
    at.isrc,
    at.name,
    at.album_image_url,
    t.streams_cumulative AS total,
    CASE WHEN p.streams_cumulative IS NULL THEN NULL ELSE (t.streams_cumulative - p.streams_cumulative)::bigint END AS daily
  FROM artist_tracks at
  JOIN today t USING (isrc)
  LEFT JOIN prev p USING (isrc)
  ORDER BY total DESC NULLS LAST, at.name ASC, at.isrc ASC
  LIMIT GREATEST(COALESCE(limit_rows, 25), 0);
$function$
;
-- acl: {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres,claw_spotibase_readonly=X/postgres}

CREATE OR REPLACE FUNCTION public.catalog_artist_top_tracks_daily(artist_id text, run_date date, limit_rows integer DEFAULT 25)
 RETURNS TABLE(isrc text, name text, album_image_url text, total bigint, daily bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH artist_tracks AS (
    SELECT
      t.isrc,
      COALESCE(t.name, t.isrc)::text AS name,
      t.spotify_album_image_url::text AS album_image_url
    FROM public.tracks t
    WHERE t.spotify_artist_ids @> ARRAY[artist_id]::text[]
  ),
  today AS (
    SELECT s.isrc, s.streams_cumulative::bigint AS streams_cumulative
    FROM public.track_daily_streams_effective_public s
    WHERE s.date = run_date
  ),
  prev AS (
    SELECT s.isrc, s.streams_cumulative::bigint AS streams_cumulative
    FROM public.track_daily_streams_effective_public s
    WHERE s.date = (run_date - INTERVAL '1 day')::date
  )
  SELECT
    at.isrc,
    at.name,
    at.album_image_url,
    t.streams_cumulative AS total,
    CASE WHEN p.streams_cumulative IS NULL THEN NULL ELSE (t.streams_cumulative - p.streams_cumulative)::bigint END AS daily
  FROM artist_tracks at
  JOIN today t USING (isrc)
  LEFT JOIN prev p USING (isrc)
  ORDER BY daily DESC NULLS LAST, total DESC NULLS LAST, at.name ASC, at.isrc ASC
  LIMIT GREATEST(COALESCE(limit_rows, 25), 0);
$function$
;
-- acl: {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres,claw_spotibase_readonly=X/postgres}
