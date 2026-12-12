CREATE OR REPLACE FUNCTION public.playlist_total_streams_for_date(playlist_key text, run_date date)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH members AS (
    SELECT m.isrc
    FROM public.playlist_memberships m
    WHERE m.playlist_key = $1
      AND m.valid_from <= $2
      AND (m.valid_to IS NULL OR m.valid_to >= $2)
    UNION
    SELECT m.isrc
    FROM public.playlist_memberships m
    WHERE $1 = 'all_catalog'
      AND m.playlist_key IN ('releases', 'ext')
      AND m.valid_from <= $2
      AND (m.valid_to IS NULL OR m.valid_to >= $2)
  )
  SELECT COALESCE(SUM(COALESCE(s.streams_cumulative, 0)), 0)::bigint
  FROM members m
  JOIN public.track_daily_streams_effective_public s
    ON s.isrc = m.isrc
   AND s.date = $2;
$function$;

CREATE OR REPLACE FUNCTION public.playlist_top_tracks_total(playlist_key text, run_date date, limit_rows integer DEFAULT 25)
 RETURNS TABLE(isrc text, name text, album_image_url text, total bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH members AS (
    SELECT m.isrc
    FROM public.playlist_memberships m
    WHERE m.playlist_key = $1
      AND m.valid_from <= $2
      AND (m.valid_to IS NULL OR m.valid_to >= $2)
    UNION
    SELECT m.isrc
    FROM public.playlist_memberships m
    WHERE $1 = 'all_catalog'
      AND m.playlist_key IN ('releases', 'ext')
      AND m.valid_from <= $2
      AND (m.valid_to IS NULL OR m.valid_to >= $2)
  ),
  today AS (
    SELECT s.isrc, COALESCE(s.streams_cumulative, 0)::bigint AS total
    FROM public.track_daily_streams_effective_public s
    WHERE s.date = $2
  )
  SELECT
    t.isrc,
    COALESCE(tr.name, t.isrc)::text AS name,
    tr.spotify_album_image_url::text AS album_image_url,
    t.total
  FROM members m
  JOIN today t ON t.isrc = m.isrc
  LEFT JOIN public.tracks tr ON tr.isrc = t.isrc
  ORDER BY t.total DESC, name ASC
  LIMIT LEAST(GREATEST(COALESCE($3, 25), 0), 100);
$function$;

REVOKE ALL ON FUNCTION public.playlist_total_streams_for_date(text, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.playlist_total_streams_for_date(text, date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.playlist_top_tracks_total(text, date, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.playlist_top_tracks_total(text, date, integer) TO authenticated, service_role;
