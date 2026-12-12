CREATE FUNCTION public.spotibase_smooth_own_catchups_and_recompute(
  p_end_date date,
  p_lookback_days integer,
  p_dry_run boolean,
  p_max_share numeric
)
RETURNS TABLE (
  catchup_date date, tracks_smoothed integer, streams_moved bigint, tracks_eligible integer,
  applied boolean, status text, first_date date, catalog_tracks integer
)
LANGUAGE plpgsql
SET search_path = public, pg_temp
SET statement_timeout = '150s'
AS $fn$
DECLARE
  v_rows jsonb;
  v_start date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('streambase:own-export'));

  SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb), min(s.first_date) FILTER (WHERE s.applied)
  INTO v_rows, v_start
  FROM public.spotibase_smooth_catchups(
    p_end_date => p_end_date,
    p_lookback_days => p_lookback_days,
    p_dry_run => p_dry_run,
    p_max_share => p_max_share
  ) s;

  IF v_start IS NOT NULL THEN
    PERFORM public.spotibase_recompute_playlist_daily_stats_cascade(v_start, p_end_date);
  END IF;

  RETURN QUERY
  SELECT s.*
  FROM jsonb_to_recordset(v_rows) AS s(
    catchup_date date, tracks_smoothed integer, streams_moved bigint, tracks_eligible integer,
    applied boolean, status text, first_date date, catalog_tracks integer
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.spotibase_smooth_own_catchups_and_recompute(date, integer, boolean, numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.spotibase_smooth_own_catchups_and_recompute(date, integer, boolean, numeric)
  TO service_role;
