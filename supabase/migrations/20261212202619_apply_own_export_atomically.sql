ALTER TABLE public.raw_exports ADD COLUMN applied_at timestamptz;

CREATE FUNCTION public.spotibase_apply_own_export(
  p_date date,
  p_run_id uuid,
  p_tracks jsonb,
  p_playlists jsonb,
  p_streams jsonb,
  p_missing text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
SET statement_timeout = '150s'
AS $fn$
DECLARE
  v_playlist record;
  v_member record;
  v_historical boolean;
  v_resume date;
  v_removed jsonb;
  v_result jsonb := '{}'::jsonb;
  v_month date := date_trunc('month', p_date)::date;
  v_packed boolean;
  v_deleted text[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('streambase:own-export'));

  IF NOT EXISTS (
    SELECT 1 FROM public.ingestion_runs WHERE id = p_run_id AND run_date = p_date
  ) THEN
    RAISE EXCEPTION 'No ingestion run % for date %', p_run_id, p_date;
  END IF;
  IF p_date < public.stream_compact_from() THEN
    RAISE EXCEPTION 'Raw CSV replay for % is outside live stream storage', p_date;
  END IF;
  -- A replay must preserve subsequent membership days, including dates between
  -- snapshots and playlists omitted from a later successful run.
  SELECT EXISTS (
    SELECT 1 FROM public.ingestion_runs r
    WHERE r.run_date > p_date AND (
      r.status = 'success'
      OR EXISTS (
        SELECT 1 FROM public.raw_exports e
        WHERE e.run_id = r.id AND e.applied_at IS NOT NULL
      )
      OR EXISTS (
        SELECT 1 FROM public.playlist_daily_stats s
        WHERE s.date = r.run_date AND s.source_run_id = r.id
      )
    )
  ) INTO v_historical;
  v_packed := p_date < public.stream_history_hot_from();
  IF v_packed AND NOT EXISTS (
    SELECT 1 FROM pg_inherits
    WHERE inhparent = 'public.track_daily_streams'::regclass
      AND inhrelid = to_regclass('public.track_daily_streams_y' || to_char(p_date, 'YYYY"m"MM'))
  ) THEN
    RAISE EXCEPTION 'Raw CSV replay for % requires a date in daily stream storage', p_date;
  END IF;

  INSERT INTO public.tracks AS t (isrc, name, release_date, first_seen, last_seen)
  SELECT r.isrc, r.name, r.release_date, r.first_seen, r.last_seen
  FROM jsonb_populate_recordset(NULL::public.tracks, p_tracks) r
  ORDER BY r.isrc
  ON CONFLICT (isrc) DO UPDATE SET
    name = EXCLUDED.name,
    release_date = EXCLUDED.release_date,
    first_seen = LEAST(t.first_seen, EXCLUDED.first_seen),
    last_seen = GREATEST(t.last_seen, EXCLUDED.last_seen);

  WITH removed AS (
    DELETE FROM public.track_daily_streams
    WHERE date = p_date AND source_run_id = p_run_id AND isrc = ANY(p_missing)
    RETURNING isrc
  )
  SELECT array_agg(isrc) INTO v_deleted FROM removed;

  INSERT INTO public.track_daily_streams (date, isrc, streams_cumulative, source_run_id)
  SELECT p_date, s.key, s.value::bigint, p_run_id
  FROM jsonb_each_text(p_streams) s
  ORDER BY s.key
  ON CONFLICT (date, isrc) DO UPDATE SET
    streams_cumulative = EXCLUDED.streams_cumulative,
    source_run_id = EXCLUDED.source_run_id;

  IF v_packed THEN
    -- Packing upserts remaining tracks. Also clear slots whose only observation
    -- in the month was removed and therefore cannot appear in the pack input.
    UPDATE public.track_streams_monthly
    SET vals[extract(day FROM p_date)::int] = NULL
    WHERE month = v_month AND isrc = ANY(v_deleted);
    PERFORM public.pack_stream_month(v_month);
  END IF;

  FOR v_playlist IN SELECT key, value FROM jsonb_each(p_playlists) ORDER BY key LOOP
    SELECT COALESCE(jsonb_agg(m.isrc ORDER BY m.isrc), '[]'::jsonb) INTO v_removed
    FROM public.playlist_memberships m
    WHERE m.playlist_key = v_playlist.key
      AND m.valid_from < p_date AND (m.valid_to IS NULL OR m.valid_to >= p_date - 1)
      AND NOT (v_playlist.value ? m.isrc);
    v_result := v_result || jsonb_build_object(v_playlist.key, v_removed);

    FOR v_member IN
      SELECT m.id, m.isrc, m.valid_from, m.valid_to
      FROM public.playlist_memberships m
      WHERE m.playlist_key = v_playlist.key
        AND m.valid_from <= p_date AND (m.valid_to IS NULL OR m.valid_to >= p_date)
        AND NOT (v_playlist.value ? m.isrc)
      FOR UPDATE
    LOOP
      IF v_member.valid_from = p_date THEN
        DELETE FROM public.playlist_memberships WHERE id = v_member.id;
      ELSE
        UPDATE public.playlist_memberships SET valid_to = p_date - 1 WHERE id = v_member.id;
      END IF;

      -- A closed interval also carries a known future boundary if old export
      -- metadata is unavailable. Preserve its days after the corrected date.
      v_resume := CASE WHEN v_historical OR v_member.valid_to > p_date THEN p_date + 1 END;
      IF v_resume IS NOT NULL AND (v_member.valid_to IS NULL OR v_member.valid_to >= v_resume) THEN
        INSERT INTO public.playlist_memberships (playlist_key, isrc, valid_from, valid_to)
        VALUES (v_playlist.key, v_member.isrc, v_resume, v_member.valid_to);
      END IF;
    END LOOP;

    INSERT INTO public.playlist_memberships (playlist_key, isrc, valid_from, valid_to)
    SELECT v_playlist.key, wanted.isrc, p_date,
           LEAST(CASE WHEN v_historical THEN p_date END, (
             SELECT min(m.valid_from) FROM public.playlist_memberships m
             WHERE m.playlist_key = v_playlist.key AND m.isrc = wanted.isrc AND m.valid_from > p_date
           ) - 1)
    FROM jsonb_array_elements_text(v_playlist.value) AS wanted(isrc)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.playlist_memberships m
      WHERE m.playlist_key = v_playlist.key AND m.isrc = wanted.isrc
        AND m.valid_from <= p_date AND (m.valid_to IS NULL OR m.valid_to >= p_date)
    );

    UPDATE public.raw_exports SET applied_at = COALESCE(applied_at, now())
    WHERE run_id = p_run_id AND playlist_key = v_playlist.key;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Missing raw export for run % and playlist %', p_run_id, v_playlist.key;
    END IF;
  END LOOP;

  RETURN v_result;
END;
$fn$;

REVOKE ALL ON FUNCTION public.spotibase_apply_own_export(date, uuid, jsonb, jsonb, jsonb, text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.spotibase_apply_own_export(date, uuid, jsonb, jsonb, jsonb, text[])
  TO service_role;
