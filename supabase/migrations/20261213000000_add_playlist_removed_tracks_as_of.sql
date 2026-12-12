CREATE OR REPLACE FUNCTION public.playlist_removed_tracks_as_of(
  playlist_key text,
  as_of_date date,
  limit_rows integer DEFAULT 500
)
RETURNS TABLE(
  isrc text,
  name text,
  album_image_url text,
  artist_names text[],
  artist_ids text[],
  valid_from date,
  valid_to date
)
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH memberships_union AS (
    SELECT m.isrc, m.valid_from::date AS valid_from, m.valid_to::date AS valid_to
    FROM public.playlist_memberships m
    WHERE m.playlist_key = $1 AND m.valid_from::date <= $2

    UNION ALL
    SELECT m.isrc, m.valid_from::date AS valid_from, m.valid_to::date AS valid_to
    FROM public.playlist_memberships m
    WHERE $1 = 'all_catalog'
      AND m.playlist_key IN ('releases', 'ext')
      AND m.valid_from::date <= $2
  ),
  memberships AS (
    SELECT
      u.isrc,
      MIN(u.valid_from) AS valid_from,
      CASE
        WHEN BOOL_OR(u.valid_to IS NULL OR u.valid_to >= $2) THEN NULL
        ELSE MAX(u.valid_to)
      END AS valid_to
    FROM memberships_union u
    GROUP BY u.isrc
  ),
  removed AS (
    SELECT isrc, valid_from, valid_to
    FROM memberships
    WHERE valid_to IS NOT NULL
  )
  SELECT
    r.isrc,
    COALESCE(t.name, r.isrc)::text AS name,
    t.spotify_album_image_url::text AS album_image_url,
    t.spotify_artist_names::text[] AS artist_names,
    t.spotify_artist_ids::text[] AS artist_ids,
    r.valid_from::date AS valid_from,
    r.valid_to::date AS valid_to
  FROM removed r
  LEFT JOIN public.tracks t USING (isrc)
  ORDER BY r.valid_to DESC, name ASC
  LIMIT GREATEST(COALESCE($3, 500), 0);
$function$;

REVOKE ALL ON FUNCTION public.playlist_removed_tracks_as_of(text, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.playlist_removed_tracks_as_of(text, date, integer) TO service_role;
