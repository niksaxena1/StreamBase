-- Health correctness for full territory scan freshness and competitor enrichment paging.

CREATE TABLE IF NOT EXISTS public.spotify_market_scan_status (
  scan_key text PRIMARY KEY CHECK (scan_key = 'full'),
  completed_at timestamptz NOT NULL
);

ALTER TABLE public.spotify_market_scan_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.spotify_market_scan_status FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.spotify_market_scan_status TO service_role;

-- Start from the latest stored scan, so the overdue alert works before the next full scan finishes.
INSERT INTO public.spotify_market_scan_status (scan_key, completed_at)
SELECT 'full', max(last_checked_at)
FROM public.spotify_track_market_availability
HAVING max(last_checked_at) IS NOT NULL
ON CONFLICT (scan_key) DO NOTHING;

CREATE OR REPLACE FUNCTION competitor.unenriched_tracks_paged(p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS TABLE(isrc text, name text, album_image_url text, missing_artists boolean, missing_image boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'competitor', 'public'
AS $function$
  SELECT
    t.isrc,
    COALESCE(t.name, t.isrc)::text AS name,
    t.spotify_album_image_url::text AS album_image_url,
    (t.spotify_artist_ids IS NULL OR array_length(t.spotify_artist_ids, 1) IS NULL)::boolean AS missing_artists,
    (t.spotify_album_image_url IS NULL)::boolean AS missing_image
  FROM competitor.tracks t
  WHERE (t.spotify_artist_ids IS NULL
     OR t.spotify_album_image_url IS NULL
     OR array_length(t.spotify_artist_ids, 1) IS NULL)
    AND t.spotify_not_found_since IS NULL
  ORDER BY t.name NULLS LAST, t.isrc
  OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  LIMIT GREATEST(COALESCE(p_limit, 50), 1);
$function$
;

REVOKE ALL ON FUNCTION competitor.unenriched_tracks_paged(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION competitor.unenriched_tracks_paged(integer, integer) TO service_role;
