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

-- The headline count must match the removed-tracks list: only tracks that are no longer
-- members on the displayed day, not every track that has ever had a closed membership.
CREATE OR REPLACE FUNCTION public.playlist_dashboard_summary(playlist_key text, as_of_date date DEFAULT NULL::date)
 RETURNS TABLE(latest_date date, prev_date date, track_count integer, total_streams_cumulative bigint, daily_streams_net bigint, est_revenue_total numeric, est_revenue_daily_net numeric, distinct_artist_count bigint, removed_tracks_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH ranked_stats AS (
    SELECT
      s.*,
      ROW_NUMBER() OVER (ORDER BY s.date DESC) AS snapshot_rank
    FROM public.playlist_daily_stats s
    WHERE s.playlist_key = $1
      AND ($2 IS NULL OR s.date <= $2)
  ),
  latest AS (
    SELECT * FROM ranked_stats WHERE snapshot_rank = 1
  ),
  prev AS (
    SELECT * FROM ranked_stats WHERE snapshot_rank = 2
  ),
  members AS (
    SELECT
      m.isrc,
      BOOL_OR(m.valid_to IS NULL OR m.valid_to >= l.date) AS is_active
    FROM public.playlist_memberships m
    CROSS JOIN latest l
    WHERE (
      ($1 <> 'all_catalog' AND m.playlist_key = $1)
      OR ($1 = 'all_catalog' AND m.playlist_key IN ('all_catalog', 'releases', 'ext'))
    )
      AND m.valid_from <= l.date
    GROUP BY m.isrc
  ),
  artist_count AS (
    SELECT COUNT(DISTINCT btrim(a.artist_id))::bigint AS n
    FROM members m
    JOIN public.tracks t USING (isrc)
    CROSS JOIN LATERAL unnest(COALESCE(t.spotify_artist_ids, ARRAY[]::text[])) AS a(artist_id)
    WHERE m.is_active
      AND a.artist_id IS NOT NULL
      AND btrim(a.artist_id) <> ''
  ),
  removed_count AS (
    SELECT LEAST(COUNT(*), 500)::bigint AS n
    FROM members m
    WHERE NOT m.is_active
  )
  SELECT
    l.date,
    p.date,
    l.track_count,
    l.total_streams_cumulative,
    l.daily_streams_net,
    l.est_revenue_total,
    l.est_revenue_daily_net,
    COALESCE((SELECT n FROM artist_count), 0::bigint),
    COALESCE((SELECT n FROM removed_count), 0::bigint)
  FROM latest l
  LEFT JOIN prev p ON TRUE;
$function$;
