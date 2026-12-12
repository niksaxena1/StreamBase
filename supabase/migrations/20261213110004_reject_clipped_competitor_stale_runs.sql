CREATE OR REPLACE FUNCTION competitor.spotibase_interpolate_stale_streams(p_start_date date DEFAULT (CURRENT_DATE - 45), p_end_date date DEFAULT CURRENT_DATE, p_max_run_days integer DEFAULT 14)
 RETURNS TABLE(overrides_written integer, tracks_affected integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'competitor', 'public'
AS $function$
DECLARE
  v_written INTEGER := 0;
  v_tracks INTEGER := 0;
BEGIN
  WITH series AS (
    SELECT
      isrc,
      date,
      streams_cumulative,
      -- Running max of all STRICTLY EARLIER snapshots (frame excludes current row).
      MAX(streams_cumulative) OVER (
        PARTITION BY isrc ORDER BY date
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ) AS prev_max
    FROM competitor.track_daily_streams
    -- One day of left context so a run starting exactly at p_start_date is detected.
    WHERE date >= p_start_date - 1 AND date <= p_end_date
  ),
  flagged AS (
    SELECT
      isrc,
      date,
      streams_cumulative,
      (prev_max IS NOT NULL AND streams_cumulative <= prev_max) AS is_bad,
      -- Group id: each valid row starts a new group; invalid rows attach to the
      -- preceding valid row's group.
      SUM(CASE WHEN prev_max IS NULL OR streams_cumulative > prev_max THEN 1 ELSE 0 END)
        OVER (PARTITION BY isrc ORDER BY date) AS grp
    FROM series
  ),
  runs AS (
    SELECT
      isrc,
      grp,
      MIN(date) FILTER (WHERE NOT is_bad) AS anchor_date,
      MAX(streams_cumulative) FILTER (WHERE NOT is_bad) AS anchor_cum,
      MIN(date) FILTER (WHERE is_bad) AS stale_start,
      MAX(date) FILTER (WHERE is_bad) AS stale_end,
      COUNT(*) FILTER (WHERE is_bad) AS stale_days
    FROM flagged
    GROUP BY isrc, grp
    HAVING COUNT(*) FILTER (WHERE is_bad) > 0
  ),
  -- Runs that are already corrected cannot produce new rows, so skip the history checks for them.
  pending AS MATERIALIZED (
    SELECT r.*
    FROM runs r
    WHERE r.stale_days > (
      SELECT COUNT(*)
      FROM competitor.track_daily_stream_overrides o
      WHERE o.isrc = r.isrc AND o.date BETWEEN r.stale_start AND r.stale_end
    )
  ),
  bounded AS (
    SELECT
      r.isrc,
      r.anchor_date,
      r.anchor_cum,
      r.stale_start,
      r.stale_end,
      r.stale_days,
      nxt.date AS next_date,
      nxt.streams_cumulative AS next_cum
    FROM pending r
    CROSS JOIN LATERAL (
      SELECT t.date, t.streams_cumulative
      FROM competitor.track_daily_streams t
      WHERE t.isrc = r.isrc
        AND t.date > r.stale_end
        AND t.streams_cumulative > r.anchor_cum
      ORDER BY t.date
      LIMIT 1
    ) nxt
    WHERE r.anchor_date IS NOT NULL
      AND r.stale_end - r.anchor_date <= p_max_run_days
      AND r.stale_days = r.stale_end - r.anchor_date
      -- Reject an anchor that only appeared to increase because the input window clipped history.
      AND NOT EXISTS (
        SELECT 1
        FROM competitor.track_daily_streams_range_isrcs(
          competitor.stream_compact_from(), p_start_date - 2, ARRAY[r.isrc]
        ) earlier
        WHERE earlier.streams_cumulative >= r.anchor_cum
      )
      -- The catch-up must be the immediate next snapshot; a later gap means the
      -- series is unreliable there and we leave it alone.
      AND nxt.date = r.stale_end + 1
  ),
  candidate_rows AS (
    SELECT
      b.isrc,
      gs.d::date AS date,
      -- Linear interpolation of the cumulative counter between the anchors.
      ROUND(
        b.anchor_cum
        + (b.next_cum - b.anchor_cum)::numeric
          * (gs.d::date - b.anchor_date)::numeric
          / NULLIF((b.next_date - b.anchor_date), 0)::numeric
      )::bigint AS interp_cum
    FROM bounded b
    CROSS JOIN LATERAL generate_series(b.stale_start, b.stale_end, INTERVAL '1 day') gs(d)
    WHERE gs.d::date >= p_start_date
  ),
  inserted AS (
    INSERT INTO competitor.track_daily_stream_overrides (date, isrc, streams_cumulative_override, note)
    SELECT c.date, c.isrc, c.interp_cum, 'auto-interp:v1'
    FROM candidate_rows c
    ON CONFLICT (date, isrc) DO NOTHING
    RETURNING isrc
  )
  SELECT COUNT(*)::int, COUNT(DISTINCT isrc)::int INTO v_written, v_tracks FROM inserted;

  RETURN QUERY SELECT v_written, v_tracks;
END;
$function$
;

