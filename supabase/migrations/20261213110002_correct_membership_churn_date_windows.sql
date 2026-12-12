CREATE OR REPLACE FUNCTION competitor.label_membership_churn(p_window_days integer DEFAULT 7, p_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(label_key text, added_count integer, removed_count integer, net integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'competitor', 'public'
AS $function$
  WITH window_bounds AS (
    SELECT (p_as_of - (p_window_days || ' days')::interval)::date AS start_date
  ),
  added AS (
    SELECT p.label_key, COUNT(*)::int AS added_count
    FROM competitor.playlist_memberships m
    JOIN competitor.playlists p USING (playlist_key)
    CROSS JOIN window_bounds w
    WHERE m.valid_from > w.start_date
      AND m.valid_from <= p_as_of
    GROUP BY p.label_key
  ),
  removed AS (
    SELECT p.label_key, COUNT(*)::int AS removed_count
    FROM competitor.playlist_memberships m
    JOIN competitor.playlists p USING (playlist_key)
    CROSS JOIN window_bounds w
    WHERE m.valid_to IS NOT NULL
      AND m.valid_to >= w.start_date
      AND m.valid_to < p_as_of
    GROUP BY p.label_key
  )
  SELECT
    l.label_key,
    COALESCE(a.added_count, 0),
    COALESCE(r.removed_count, 0),
    COALESCE(a.added_count, 0) - COALESCE(r.removed_count, 0)
  FROM competitor.labels l
  LEFT JOIN added a USING (label_key)
  LEFT JOIN removed r USING (label_key)
  ORDER BY l.display_name;
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_membership_churn(p_window_days integer DEFAULT 7, p_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(added_count integer, removed_count integer, net integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH window_bounds AS (
    SELECT (p_as_of - (p_window_days || ' days')::interval)::date AS start_date
  ),
  scope AS (
    SELECT m.playlist_key, m.isrc, m.valid_from, m.valid_to
    FROM public.playlist_memberships m
    WHERE m.playlist_key IN ('releases', 'ext')
  ),
  added AS (
    SELECT COUNT(*)::int AS n
    FROM scope m
    CROSS JOIN window_bounds w
    WHERE m.valid_from > w.start_date
      AND m.valid_from <= p_as_of
  ),
  removed AS (
    SELECT COUNT(*)::int AS n
    FROM scope m
    CROSS JOIN window_bounds w
    WHERE m.valid_to IS NOT NULL
      AND m.valid_to >= w.start_date
      AND m.valid_to < p_as_of
  )
  SELECT
    COALESCE((SELECT n FROM added), 0),
    COALESCE((SELECT n FROM removed), 0),
    COALESCE((SELECT n FROM added), 0) - COALESCE((SELECT n FROM removed), 0);
$function$
;

