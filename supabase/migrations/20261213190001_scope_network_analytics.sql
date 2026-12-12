-- Match the membership rules of each schema's artist_collaboration_graph.
-- Required scope arguments distinguish the new overloads from the existing RPC signatures.

CREATE OR REPLACE FUNCTION public.network_scope_isrcs(p_playlist_key text, p_scope_playlists text[], p_scope_playlist_mode text)
 RETURNS TABLE(isrc text)
 LANGUAGE sql
 STABLE
AS $function$
  WITH
  scope_keys AS (
    SELECT COALESCE(
      array_agg(DISTINCT btrim(x)) FILTER (WHERE x IS NOT NULL AND btrim(x) <> ''),
      ARRAY[]::text[]
    ) AS keys
    FROM unnest(coalesce(p_scope_playlists, array[]::text[])) AS t(x)
  ),
  key_count AS (
    SELECT coalesce(cardinality(sk.keys), 0) AS n
    FROM scope_keys sk
  ),
  mode_norm AS (
    SELECT CASE
      WHEN lower(btrim(coalesce(p_scope_playlist_mode, 'any'))) = 'all' THEN 'all'
      WHEN lower(btrim(coalesce(p_scope_playlist_mode, 'any'))) = 'none' THEN 'none'
      ELSE 'any'
    END AS m
  ),
  multi_active AS (
    SELECT (kc.n > 0) AS on
    FROM key_count kc
  ),

  multi_any AS (
    SELECT DISTINCT m.isrc
    FROM public.playlist_memberships m
    CROSS JOIN scope_keys sk
    CROSS JOIN mode_norm mn
    CROSS JOIN multi_active ma
    WHERE ma.on
      AND mn.m = 'any'
      AND m.playlist_key = ANY (sk.keys)
      AND m.valid_from <= CURRENT_DATE
      AND (m.valid_to IS NULL OR m.valid_to >= CURRENT_DATE)
  ),

  multi_all AS (
    SELECT z.isrc
    FROM (
      SELECT m.isrc, count(DISTINCT m.playlist_key)::int AS pc
      FROM public.playlist_memberships m
      CROSS JOIN scope_keys sk
      CROSS JOIN mode_norm mn
      CROSS JOIN multi_active ma
      WHERE ma.on
        AND mn.m = 'all'
        AND m.playlist_key = ANY (sk.keys)
        AND m.valid_from <= CURRENT_DATE
        AND (m.valid_to IS NULL OR m.valid_to >= CURRENT_DATE)
      GROUP BY m.isrc
    ) z
    CROSS JOIN key_count kc
    WHERE z.pc = kc.n AND kc.n > 0
  ),

  exclude_union AS (
    SELECT DISTINCT m.isrc
    FROM public.playlist_memberships m
    CROSS JOIN scope_keys sk
    CROSS JOIN mode_norm mn
    CROSS JOIN multi_active ma
    WHERE ma.on
      AND mn.m = 'none'
      AND m.playlist_key = ANY (sk.keys)
      AND m.valid_from <= CURRENT_DATE
      AND (m.valid_to IS NULL OR m.valid_to >= CURRENT_DATE)
  ),

  multi_none AS (
    SELECT t.isrc
    FROM public.tracks t
    CROSS JOIN mode_norm mn
    CROSS JOIN multi_active ma
    WHERE ma.on
      AND mn.m = 'none'
      AND t.isrc IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM exclude_union x WHERE x.isrc = t.isrc)
  ),

  single_playlist AS (
    SELECT DISTINCT cm.isrc
    FROM (
      SELECT u.isrc, max(u.valid_from) AS valid_from
      FROM (
        SELECT
          m.isrc,
          m.valid_from::date AS valid_from,
          m.valid_to::date AS valid_to
        FROM public.playlist_memberships m
        CROSS JOIN multi_active ma
        WHERE NOT ma.on
          AND p_playlist_key IS NOT NULL
          AND btrim(p_playlist_key) <> ''
          AND m.playlist_key = p_playlist_key
          AND m.valid_from <= CURRENT_DATE
          AND (m.valid_to IS NULL OR m.valid_to >= CURRENT_DATE)
      ) u
      GROUP BY u.isrc
    ) cm
    CROSS JOIN multi_active ma
    WHERE NOT ma.on
      AND p_playlist_key IS NOT NULL
      AND btrim(p_playlist_key) <> ''
  ),

  catalog_all AS (
    SELECT t.isrc
    FROM public.tracks t
    CROSS JOIN multi_active ma
    WHERE NOT ma.on
      AND (p_playlist_key IS NULL OR btrim(p_playlist_key) = '')
  ),

  scoped_isrcs AS (
    SELECT isrc FROM multi_any
    UNION ALL
    SELECT isrc FROM multi_all
    UNION ALL
    SELECT isrc FROM multi_none
    UNION ALL
    SELECT isrc FROM single_playlist
    UNION ALL
    SELECT isrc FROM catalog_all
  )
  SELECT scoped_isrcs.isrc FROM scoped_isrcs;
$function$;

REVOKE ALL ON FUNCTION public.network_scope_isrcs(text, text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.network_scope_isrcs(text, text[], text) TO service_role;

CREATE OR REPLACE FUNCTION public.network_selection_scoped_isrcs(p_artist_ids text[], p_hide_non_primary boolean, p_playlist_key text, p_scope_playlists text[], p_scope_playlist_mode text, p_limit integer, p_offset integer)
 RETURNS TABLE(isrc text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH artists_input AS (
    SELECT DISTINCT btrim(x) AS artist_id
    FROM unnest(p_artist_ids) AS t(x)
    WHERE x IS NOT NULL AND btrim(x) <> ''
  ),
  scoped_isrcs AS (
    SELECT isrc FROM public.network_scope_isrcs(p_playlist_key, p_scope_playlists, p_scope_playlist_mode)
  ),

  primary_rows AS (
    SELECT
      t.isrc,
      t.spotify_artist_ids[1] AS artist_id
    FROM public.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_tracks AS (
    SELECT
      t.isrc,
      a.artist_id
    FROM public.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    CROSS JOIN LATERAL unnest(t.spotify_artist_ids) AS a(artist_id)
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_scoped_isrcs AS (
    SELECT DISTINCT pr.artist_id, pr.isrc
    FROM primary_rows pr
    INNER JOIN artists_input ai ON ai.artist_id = pr.artist_id
    WHERE p_hide_non_primary
    UNION ALL
    SELECT DISTINCT at.artist_id, at.isrc
    FROM artist_tracks at
    INNER JOIN artists_input ai ON ai.artist_id = at.artist_id
    WHERE NOT p_hide_non_primary
  ),

  selection_isrcs AS (
    SELECT DISTINCT x.isrc
    FROM artist_scoped_isrcs x
  ),

  ordered AS (
    SELECT si.isrc
    FROM selection_isrcs si
    ORDER BY si.isrc
    LIMIT greatest(0, least(coalesce(p_limit, 8000), 50000))
    OFFSET greatest(0, coalesce(p_offset, 0))
  )

  SELECT ordered.isrc FROM ordered ORDER BY ordered.isrc;
$function$
;

REVOKE ALL ON FUNCTION public.network_selection_scoped_isrcs(text[], boolean, text, text[], text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.network_selection_scoped_isrcs(text[], boolean, text, text[], text, integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.network_selection_scoped_track_totals(p_artist_ids text[], p_hide_non_primary boolean, p_playlist_key text, p_scope_playlists text[], p_scope_playlist_mode text)
 RETURNS TABLE(track_count bigint, total_streams bigint, daily_streams bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH artists_input AS (
    SELECT DISTINCT btrim(x) AS artist_id
    FROM unnest(p_artist_ids) AS t(x)
    WHERE x IS NOT NULL AND btrim(x) <> ''
  ),
  scoped_isrcs AS (
    SELECT isrc FROM public.network_scope_isrcs(p_playlist_key, p_scope_playlists, p_scope_playlist_mode)
  ),

  primary_rows AS (
    SELECT
      t.isrc,
      t.spotify_artist_ids[1] AS artist_id
    FROM public.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_tracks AS (
    SELECT
      t.isrc,
      a.artist_id
    FROM public.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    CROSS JOIN LATERAL unnest(t.spotify_artist_ids) AS a(artist_id)
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_scoped_isrcs AS (
    SELECT DISTINCT pr.artist_id, pr.isrc
    FROM primary_rows pr
    INNER JOIN artists_input ai ON ai.artist_id = pr.artist_id
    WHERE p_hide_non_primary
    UNION ALL
    SELECT DISTINCT at.artist_id, at.isrc
    FROM artist_tracks at
    INNER JOIN artists_input ai ON ai.artist_id = at.artist_id
    WHERE NOT p_hide_non_primary
  ),

  selection_isrcs AS (
    SELECT DISTINCT isrc
    FROM artist_scoped_isrcs
  ),

  latest AS (
    SELECT public.effective_latest_date() AS d
  ),
  previous AS (
    SELECT public.effective_previous_date((SELECT d FROM latest)) AS d
  ),

  stream_by_isrc AS (
    SELECT
      s.isrc,
      max(s.streams_cumulative) FILTER (WHERE s.date = (SELECT d FROM latest)) AS cum_latest,
      max(s.streams_cumulative) FILTER (WHERE s.date = (SELECT d FROM previous)) AS cum_prev
    FROM public.track_daily_streams_effective_hot s
    INNER JOIN selection_isrcs r ON r.isrc = s.isrc
    WHERE s.date IN ((SELECT d FROM latest), (SELECT d FROM previous))
    GROUP BY s.isrc
  ),

  stream_metrics AS (
    SELECT
      s.isrc,
      coalesce(s.cum_latest, 0)::bigint AS total_streams,
      CASE
        WHEN s.cum_latest IS NOT NULL AND s.cum_prev IS NOT NULL
        THEN greatest(0, s.cum_latest - s.cum_prev)::bigint
        ELSE NULL::bigint
      END AS daily_streams
    FROM stream_by_isrc s
  ),

  aggregated AS (
    SELECT
      count(DISTINCT u.isrc)::bigint AS track_count,
      coalesce(sum(sm.total_streams), 0)::bigint AS total_streams,
      coalesce(
        sum(CASE WHEN sm.daily_streams IS NOT NULL THEN sm.daily_streams ELSE 0 END),
        0
      )::bigint AS daily_streams
    FROM selection_isrcs u
    LEFT JOIN stream_metrics sm ON sm.isrc = u.isrc
  )

  SELECT track_count, total_streams, daily_streams FROM aggregated;
$function$
;

REVOKE ALL ON FUNCTION public.network_selection_scoped_track_totals(text[], boolean, text, text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.network_selection_scoped_track_totals(text[], boolean, text, text[], text) TO service_role;

CREATE OR REPLACE FUNCTION public.network_export_artist_stream_stats(p_artist_ids text[], p_hide_non_primary boolean, p_playlist_key text, p_scope_playlists text[], p_scope_playlist_mode text)
 RETURNS TABLE(artist_id text, tracks_in_scope bigint, total_streams_in_scope bigint, daily_streams_in_scope bigint, tracks_all_catalog bigint, total_streams_all_catalog bigint, daily_streams_all_catalog bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH artists_input AS (
    SELECT DISTINCT btrim(x) AS artist_id
    FROM unnest(p_artist_ids) AS t(x)
    WHERE x IS NOT NULL AND btrim(x) <> ''
  ),
  scoped_isrcs AS (
    SELECT isrc FROM public.network_scope_isrcs(p_playlist_key, p_scope_playlists, p_scope_playlist_mode)
  ),

  primary_rows AS (
    SELECT
      t.isrc,
      t.spotify_artist_ids[1] AS artist_id
    FROM public.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_tracks AS (
    SELECT
      t.isrc,
      a.artist_id
    FROM public.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    CROSS JOIN LATERAL unnest(t.spotify_artist_ids) AS a(artist_id)
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_scoped_isrcs AS (
    SELECT DISTINCT pr.artist_id, pr.isrc
    FROM primary_rows pr
    INNER JOIN artists_input ai ON ai.artist_id = pr.artist_id
    WHERE p_hide_non_primary
    UNION ALL
    SELECT DISTINCT at.artist_id, at.isrc
    FROM artist_tracks at
    INNER JOIN artists_input ai ON ai.artist_id = at.artist_id
    WHERE NOT p_hide_non_primary
  ),

  artist_all_isrcs AS (
    SELECT DISTINCT ui.artist_id, t.isrc
    FROM artists_input ui
    INNER JOIN public.tracks t ON t.spotify_artist_ids @> ARRAY[ui.artist_id]::text[]
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  relevant_isrcs AS (
    SELECT isrc FROM artist_scoped_isrcs
    UNION
    SELECT isrc FROM artist_all_isrcs
  ),

  latest AS (
    SELECT public.effective_latest_date() AS d
  ),
  previous AS (
    SELECT public.effective_previous_date((SELECT d FROM latest)) AS d
  ),

  stream_by_isrc AS (
    SELECT
      s.isrc,
      max(s.streams_cumulative) FILTER (WHERE s.date = (SELECT d FROM latest)) AS cum_latest,
      max(s.streams_cumulative) FILTER (WHERE s.date = (SELECT d FROM previous)) AS cum_prev
    FROM public.track_daily_streams_effective_hot s
    INNER JOIN relevant_isrcs r ON r.isrc = s.isrc
    WHERE s.date IN ((SELECT d FROM latest), (SELECT d FROM previous))
    GROUP BY s.isrc
  ),

  stream_metrics AS (
    SELECT
      s.isrc,
      coalesce(s.cum_latest, 0)::bigint AS total_streams,
      CASE
        WHEN s.cum_latest IS NOT NULL AND s.cum_prev IS NOT NULL
        THEN greatest(0, s.cum_latest - s.cum_prev)::bigint
        ELSE NULL::bigint
      END AS daily_streams
    FROM stream_by_isrc s
  ),

  scoped_agg AS (
    SELECT
      si.artist_id,
      count(DISTINCT si.isrc)::bigint AS tracks_in_scope,
      coalesce(sum(sm.total_streams), 0)::bigint AS total_streams_in_scope,
      coalesce(
        sum(CASE WHEN sm.daily_streams IS NOT NULL THEN sm.daily_streams ELSE 0 END),
        0
      )::bigint AS daily_streams_in_scope
    FROM artist_scoped_isrcs si
    LEFT JOIN stream_metrics sm ON sm.isrc = si.isrc
    GROUP BY si.artist_id
  ),

  all_agg AS (
    SELECT
      aai.artist_id,
      count(DISTINCT aai.isrc)::bigint AS tracks_all_catalog,
      coalesce(sum(sm.total_streams), 0)::bigint AS total_streams_all_catalog,
      coalesce(
        sum(CASE WHEN sm.daily_streams IS NOT NULL THEN sm.daily_streams ELSE 0 END),
        0
      )::bigint AS daily_streams_all_catalog
    FROM artist_all_isrcs aai
    LEFT JOIN stream_metrics sm ON sm.isrc = aai.isrc
    GROUP BY aai.artist_id
  )

  SELECT
    ai.artist_id,
    coalesce(sa.tracks_in_scope, 0)::bigint AS tracks_in_scope,
    coalesce(sa.total_streams_in_scope, 0)::bigint AS total_streams_in_scope,
    coalesce(sa.daily_streams_in_scope, 0)::bigint AS daily_streams_in_scope,
    coalesce(aa.tracks_all_catalog, 0)::bigint AS tracks_all_catalog,
    coalesce(aa.total_streams_all_catalog, 0)::bigint AS total_streams_all_catalog,
    coalesce(aa.daily_streams_all_catalog, 0)::bigint AS daily_streams_all_catalog
  FROM artists_input ai
  LEFT JOIN scoped_agg sa ON sa.artist_id = ai.artist_id
  LEFT JOIN all_agg aa ON aa.artist_id = ai.artist_id;
$function$
;

REVOKE ALL ON FUNCTION public.network_export_artist_stream_stats(text[], boolean, text, text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.network_export_artist_stream_stats(text[], boolean, text, text[], text) TO service_role;

CREATE OR REPLACE FUNCTION competitor.network_scope_isrcs(p_label_key text, p_playlist_key text, p_scope_playlists text[], p_scope_playlist_mode text)
 RETURNS TABLE(isrc text)
 LANGUAGE sql
 STABLE
AS $function$
  WITH
  label_norm AS (
    SELECT btrim(coalesce(p_label_key, '')) AS label_key
  ),
  label_playlist_keys AS (
    SELECT coalesce(
      (
        SELECT array_agg(p.playlist_key ORDER BY p.display_order NULLS LAST, p.display_name)
        FROM competitor.playlists p
        WHERE p.label_key = ln.label_key
          AND p.is_active = true
      ),
      ARRAY[]::text[]
    ) AS keys
    FROM label_norm ln
    WHERE ln.label_key <> ''
    UNION ALL
    SELECT ARRAY[]::text[] AS keys
    FROM label_norm ln
    WHERE ln.label_key = ''
  ),
  scope_keys_raw AS (
    SELECT COALESCE(
      array_agg(DISTINCT btrim(x)) FILTER (WHERE x IS NOT NULL AND btrim(x) <> ''),
      ARRAY[]::text[]
    ) AS keys
    FROM unnest(coalesce(p_scope_playlists, array[]::text[])) AS t(x)
  ),
  scope_keys AS (
    SELECT coalesce(
      (
        SELECT array_agg(DISTINCT sk)
        FROM scope_keys_raw sr
        CROSS JOIN unnest(sr.keys) AS u(sk)
        CROSS JOIN label_playlist_keys lpk
        WHERE sk = ANY (lpk.keys)
      ),
      ARRAY[]::text[]
    ) AS keys
    FROM label_playlist_keys lpk
    LIMIT 1
  ),
  single_playlist_valid AS (
    SELECT CASE
      WHEN btrim(coalesce(p_playlist_key, '')) = '' THEN NULL::text
      WHEN btrim(p_playlist_key) = ANY (lpk.keys) THEN btrim(p_playlist_key)
      ELSE NULL::text
    END AS playlist_key
    FROM label_playlist_keys lpk
  ),
  key_count AS (
    SELECT coalesce(cardinality(sk.keys), 0) AS n
    FROM scope_keys sk
  ),
  mode_norm AS (
    SELECT CASE
      WHEN lower(btrim(coalesce(p_scope_playlist_mode, 'any'))) = 'all' THEN 'all'
      WHEN lower(btrim(coalesce(p_scope_playlist_mode, 'any'))) = 'none' THEN 'none'
      ELSE 'any'
    END AS m
  ),
  multi_active AS (
    SELECT (kc.n > 0) AS on
    FROM key_count kc
  ),
  multi_any AS (
    SELECT DISTINCT m.isrc
    FROM competitor.playlist_memberships m
    CROSS JOIN scope_keys sk
    CROSS JOIN mode_norm mn
    CROSS JOIN multi_active ma
    CROSS JOIN label_norm ln
    WHERE ma.on
      AND mn.m = 'any'
      AND m.playlist_key = ANY (sk.keys)
      AND m.valid_from <= CURRENT_DATE
      AND (m.valid_to IS NULL OR m.valid_to >= CURRENT_DATE)
      AND EXISTS (
        SELECT 1
        FROM competitor.playlists p
        WHERE p.playlist_key = m.playlist_key
          AND p.label_key = ln.label_key
      )
  ),
  multi_all AS (
    SELECT z.isrc
    FROM (
      SELECT m.isrc, count(DISTINCT m.playlist_key)::int AS pc
      FROM competitor.playlist_memberships m
      CROSS JOIN scope_keys sk
      CROSS JOIN mode_norm mn
      CROSS JOIN multi_active ma
      WHERE ma.on
        AND mn.m = 'all'
        AND m.playlist_key = ANY (sk.keys)
        AND m.valid_from <= CURRENT_DATE
        AND (m.valid_to IS NULL OR m.valid_to >= CURRENT_DATE)
      GROUP BY m.isrc
    ) z
    CROSS JOIN key_count kc
    WHERE z.pc = kc.n AND kc.n > 0
  ),
  exclude_union AS (
    SELECT DISTINCT m.isrc
    FROM competitor.playlist_memberships m
    CROSS JOIN scope_keys sk
    CROSS JOIN mode_norm mn
    CROSS JOIN multi_active ma
    WHERE ma.on
      AND mn.m = 'none'
      AND m.playlist_key = ANY (sk.keys)
      AND m.valid_from <= CURRENT_DATE
      AND (m.valid_to IS NULL OR m.valid_to >= CURRENT_DATE)
  ),
  label_scoped_isrcs AS (
    SELECT DISTINCT m.isrc
    FROM competitor.playlist_memberships m
    JOIN competitor.playlists p ON p.playlist_key = m.playlist_key
    CROSS JOIN label_norm ln
    WHERE ln.label_key <> ''
      AND p.label_key = ln.label_key
      AND m.valid_from <= CURRENT_DATE
      AND (m.valid_to IS NULL OR m.valid_to >= CURRENT_DATE)
  ),
  multi_none AS (
    SELECT ls.isrc
    FROM label_scoped_isrcs ls
    CROSS JOIN mode_norm mn
    CROSS JOIN multi_active ma
    WHERE ma.on
      AND mn.m = 'none'
      AND NOT EXISTS (SELECT 1 FROM exclude_union x WHERE x.isrc = ls.isrc)
  ),
  single_playlist AS (
    SELECT DISTINCT cm.isrc
    FROM (
      SELECT u.isrc, max(u.valid_from) AS valid_from
      FROM (
        SELECT m.isrc, m.valid_from::date AS valid_from, m.valid_to::date AS valid_to
        FROM competitor.playlist_memberships m
        CROSS JOIN multi_active ma
        CROSS JOIN single_playlist_valid spv
        WHERE NOT ma.on
          AND spv.playlist_key IS NOT NULL
          AND m.playlist_key = spv.playlist_key
          AND m.valid_from <= CURRENT_DATE
          AND (m.valid_to IS NULL OR m.valid_to >= CURRENT_DATE)
      ) u
      GROUP BY u.isrc
    ) cm
    CROSS JOIN multi_active ma
    CROSS JOIN single_playlist_valid spv
    WHERE NOT ma.on AND spv.playlist_key IS NOT NULL
  ),
  catalog_all AS (
    SELECT ls.isrc
    FROM label_scoped_isrcs ls
    CROSS JOIN multi_active ma
    CROSS JOIN single_playlist_valid spv
    CROSS JOIN label_norm ln
    WHERE NOT ma.on AND spv.playlist_key IS NULL AND ln.label_key <> ''
  ),
  scoped_isrcs AS (
    SELECT isrc FROM multi_any
    UNION ALL SELECT isrc FROM multi_all
    UNION ALL SELECT isrc FROM multi_none
    UNION ALL SELECT isrc FROM single_playlist
    UNION ALL SELECT isrc FROM catalog_all
  )
  SELECT scoped_isrcs.isrc FROM scoped_isrcs;
$function$;

REVOKE ALL ON FUNCTION competitor.network_scope_isrcs(text, text, text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION competitor.network_scope_isrcs(text, text, text[], text) TO service_role;

CREATE OR REPLACE FUNCTION competitor.network_selection_scoped_isrcs(p_artist_ids text[], p_hide_non_primary boolean, p_label_key text, p_playlist_key text, p_scope_playlists text[], p_scope_playlist_mode text, p_limit integer, p_offset integer)
 RETURNS TABLE(isrc text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'competitor', 'public'
AS $function$
  WITH artists_input AS (
    SELECT DISTINCT btrim(x) AS artist_id
    FROM unnest(p_artist_ids) AS t(x)
    WHERE x IS NOT NULL AND btrim(x) <> ''
  ),
  scoped_isrcs AS (
    SELECT isrc FROM competitor.network_scope_isrcs(p_label_key, p_playlist_key, p_scope_playlists, p_scope_playlist_mode)
  ),

  primary_rows AS (
    SELECT
      t.isrc,
      t.spotify_artist_ids[1] AS artist_id
    FROM competitor.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_tracks AS (
    SELECT
      t.isrc,
      a.artist_id
    FROM competitor.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    CROSS JOIN LATERAL unnest(t.spotify_artist_ids) AS a(artist_id)
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_scoped_isrcs AS (
    SELECT DISTINCT pr.artist_id, pr.isrc
    FROM primary_rows pr
    INNER JOIN artists_input ai ON ai.artist_id = pr.artist_id
    WHERE p_hide_non_primary
    UNION ALL
    SELECT DISTINCT at.artist_id, at.isrc
    FROM artist_tracks at
    INNER JOIN artists_input ai ON ai.artist_id = at.artist_id
    WHERE NOT p_hide_non_primary
  ),

  selection_isrcs AS (
    SELECT DISTINCT x.isrc
    FROM artist_scoped_isrcs x
  ),

  ordered AS (
    SELECT si.isrc
    FROM selection_isrcs si
    ORDER BY si.isrc
    LIMIT greatest(0, least(coalesce(p_limit, 8000), 50000))
    OFFSET greatest(0, coalesce(p_offset, 0))
  )

  SELECT ordered.isrc FROM ordered ORDER BY ordered.isrc;
$function$
;

REVOKE ALL ON FUNCTION competitor.network_selection_scoped_isrcs(text[], boolean, text, text, text[], text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION competitor.network_selection_scoped_isrcs(text[], boolean, text, text, text[], text, integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION competitor.network_selection_scoped_track_totals(p_artist_ids text[], p_hide_non_primary boolean, p_label_key text, p_playlist_key text, p_scope_playlists text[], p_scope_playlist_mode text)
 RETURNS TABLE(track_count bigint, total_streams bigint, daily_streams bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'competitor', 'public'
AS $function$
  WITH artists_input AS (
    SELECT DISTINCT btrim(x) AS artist_id
    FROM unnest(p_artist_ids) AS t(x)
    WHERE x IS NOT NULL AND btrim(x) <> ''
  ),
  scoped_isrcs AS (
    SELECT isrc FROM competitor.network_scope_isrcs(p_label_key, p_playlist_key, p_scope_playlists, p_scope_playlist_mode)
  ),

  primary_rows AS (
    SELECT
      t.isrc,
      t.spotify_artist_ids[1] AS artist_id
    FROM competitor.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_tracks AS (
    SELECT
      t.isrc,
      a.artist_id
    FROM competitor.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    CROSS JOIN LATERAL unnest(t.spotify_artist_ids) AS a(artist_id)
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_scoped_isrcs AS (
    SELECT DISTINCT pr.artist_id, pr.isrc
    FROM primary_rows pr
    INNER JOIN artists_input ai ON ai.artist_id = pr.artist_id
    WHERE p_hide_non_primary
    UNION ALL
    SELECT DISTINCT at.artist_id, at.isrc
    FROM artist_tracks at
    INNER JOIN artists_input ai ON ai.artist_id = at.artist_id
    WHERE NOT p_hide_non_primary
  ),

  selection_isrcs AS (
    SELECT DISTINCT isrc
    FROM artist_scoped_isrcs
  ),

  latest AS (
    SELECT competitor.effective_latest_date() AS d
  ),
  previous AS (
    SELECT competitor.effective_previous_date((SELECT d FROM latest)) AS d
  ),

  stream_by_isrc AS (
    SELECT
      s.isrc,
      max(s.streams_cumulative) FILTER (WHERE s.date = (SELECT d FROM latest)) AS cum_latest,
      max(s.streams_cumulative) FILTER (WHERE s.date = (SELECT d FROM previous)) AS cum_prev
    FROM competitor.track_daily_streams_effective_hot s
    INNER JOIN selection_isrcs r ON r.isrc = s.isrc
    WHERE s.date IN ((SELECT d FROM latest), (SELECT d FROM previous))
    GROUP BY s.isrc
  ),

  stream_metrics AS (
    SELECT
      s.isrc,
      coalesce(s.cum_latest, 0)::bigint AS total_streams,
      CASE
        WHEN s.cum_latest IS NOT NULL AND s.cum_prev IS NOT NULL
        THEN greatest(0, s.cum_latest - s.cum_prev)::bigint
        ELSE NULL::bigint
      END AS daily_streams
    FROM stream_by_isrc s
  ),

  aggregated AS (
    SELECT
      count(DISTINCT u.isrc)::bigint AS track_count,
      coalesce(sum(sm.total_streams), 0)::bigint AS total_streams,
      coalesce(
        sum(CASE WHEN sm.daily_streams IS NOT NULL THEN sm.daily_streams ELSE 0 END),
        0
      )::bigint AS daily_streams
    FROM selection_isrcs u
    LEFT JOIN stream_metrics sm ON sm.isrc = u.isrc
  )

  SELECT track_count, total_streams, daily_streams FROM aggregated;
$function$
;

REVOKE ALL ON FUNCTION competitor.network_selection_scoped_track_totals(text[], boolean, text, text, text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION competitor.network_selection_scoped_track_totals(text[], boolean, text, text, text[], text) TO service_role;

CREATE OR REPLACE FUNCTION competitor.network_export_artist_stream_stats(p_artist_ids text[], p_hide_non_primary boolean, p_label_key text, p_playlist_key text, p_scope_playlists text[], p_scope_playlist_mode text)
 RETURNS TABLE(artist_id text, tracks_in_scope bigint, total_streams_in_scope bigint, daily_streams_in_scope bigint, tracks_all_catalog bigint, total_streams_all_catalog bigint, daily_streams_all_catalog bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'competitor', 'public'
AS $function$
  WITH artists_input AS (
    SELECT DISTINCT btrim(x) AS artist_id
    FROM unnest(p_artist_ids) AS t(x)
    WHERE x IS NOT NULL AND btrim(x) <> ''
  ),
  scoped_isrcs AS (
    SELECT isrc FROM competitor.network_scope_isrcs(p_label_key, p_playlist_key, p_scope_playlists, p_scope_playlist_mode)
  ),

  primary_rows AS (
    SELECT
      t.isrc,
      t.spotify_artist_ids[1] AS artist_id
    FROM competitor.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_tracks AS (
    SELECT
      t.isrc,
      a.artist_id
    FROM competitor.tracks t
    INNER JOIN scoped_isrcs s ON s.isrc = t.isrc
    CROSS JOIN LATERAL unnest(t.spotify_artist_ids) AS a(artist_id)
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  artist_scoped_isrcs AS (
    SELECT DISTINCT pr.artist_id, pr.isrc
    FROM primary_rows pr
    INNER JOIN artists_input ai ON ai.artist_id = pr.artist_id
    WHERE p_hide_non_primary
    UNION ALL
    SELECT DISTINCT at.artist_id, at.isrc
    FROM artist_tracks at
    INNER JOIN artists_input ai ON ai.artist_id = at.artist_id
    WHERE NOT p_hide_non_primary
  ),

  artist_all_isrcs AS (
    SELECT DISTINCT ui.artist_id, t.isrc
    FROM artists_input ui
    INNER JOIN competitor.tracks t ON t.spotify_artist_ids @> ARRAY[ui.artist_id]::text[]
    JOIN competitor.network_scope_isrcs(p_label_key, NULL, NULL, 'any') label_tracks ON label_tracks.isrc = t.isrc
    WHERE t.spotify_artist_ids IS NOT NULL
      AND array_length(t.spotify_artist_ids, 1) > 0
  ),

  relevant_isrcs AS (
    SELECT isrc FROM artist_scoped_isrcs
    UNION
    SELECT isrc FROM artist_all_isrcs
  ),

  latest AS (
    SELECT competitor.effective_latest_date() AS d
  ),
  previous AS (
    SELECT competitor.effective_previous_date((SELECT d FROM latest)) AS d
  ),

  stream_by_isrc AS (
    SELECT
      s.isrc,
      max(s.streams_cumulative) FILTER (WHERE s.date = (SELECT d FROM latest)) AS cum_latest,
      max(s.streams_cumulative) FILTER (WHERE s.date = (SELECT d FROM previous)) AS cum_prev
    FROM competitor.track_daily_streams_effective_hot s
    INNER JOIN relevant_isrcs r ON r.isrc = s.isrc
    WHERE s.date IN ((SELECT d FROM latest), (SELECT d FROM previous))
    GROUP BY s.isrc
  ),

  stream_metrics AS (
    SELECT
      s.isrc,
      coalesce(s.cum_latest, 0)::bigint AS total_streams,
      CASE
        WHEN s.cum_latest IS NOT NULL AND s.cum_prev IS NOT NULL
        THEN greatest(0, s.cum_latest - s.cum_prev)::bigint
        ELSE NULL::bigint
      END AS daily_streams
    FROM stream_by_isrc s
  ),

  scoped_agg AS (
    SELECT
      si.artist_id,
      count(DISTINCT si.isrc)::bigint AS tracks_in_scope,
      coalesce(sum(sm.total_streams), 0)::bigint AS total_streams_in_scope,
      coalesce(
        sum(CASE WHEN sm.daily_streams IS NOT NULL THEN sm.daily_streams ELSE 0 END),
        0
      )::bigint AS daily_streams_in_scope
    FROM artist_scoped_isrcs si
    LEFT JOIN stream_metrics sm ON sm.isrc = si.isrc
    GROUP BY si.artist_id
  ),

  all_agg AS (
    SELECT
      aai.artist_id,
      count(DISTINCT aai.isrc)::bigint AS tracks_all_catalog,
      coalesce(sum(sm.total_streams), 0)::bigint AS total_streams_all_catalog,
      coalesce(
        sum(CASE WHEN sm.daily_streams IS NOT NULL THEN sm.daily_streams ELSE 0 END),
        0
      )::bigint AS daily_streams_all_catalog
    FROM artist_all_isrcs aai
    LEFT JOIN stream_metrics sm ON sm.isrc = aai.isrc
    GROUP BY aai.artist_id
  )

  SELECT
    ai.artist_id,
    coalesce(sa.tracks_in_scope, 0)::bigint AS tracks_in_scope,
    coalesce(sa.total_streams_in_scope, 0)::bigint AS total_streams_in_scope,
    coalesce(sa.daily_streams_in_scope, 0)::bigint AS daily_streams_in_scope,
    coalesce(aa.tracks_all_catalog, 0)::bigint AS tracks_all_catalog,
    coalesce(aa.total_streams_all_catalog, 0)::bigint AS total_streams_all_catalog,
    coalesce(aa.daily_streams_all_catalog, 0)::bigint AS daily_streams_all_catalog
  FROM artists_input ai
  LEFT JOIN scoped_agg sa ON sa.artist_id = ai.artist_id
  LEFT JOIN all_agg aa ON aa.artist_id = ai.artist_id;
$function$
;

REVOKE ALL ON FUNCTION competitor.network_export_artist_stream_stats(text[], boolean, text, text, text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION competitor.network_export_artist_stream_stats(text[], boolean, text, text, text[], text) TO service_role;
