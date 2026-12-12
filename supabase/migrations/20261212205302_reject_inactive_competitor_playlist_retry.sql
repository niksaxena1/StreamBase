CREATE OR REPLACE FUNCTION competitor.onboard_competitor(p_label_mode text, p_label_key text, p_label_display_name text, p_accent_hex text, p_playlist_key text, p_playlist_display_name text, p_spotify_playlist_id text, p_sot_playlist_id bigint, p_sot_dashboard_url text, p_sot_dashboard_name text, p_min_rows integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'competitor'
AS $function$
DECLARE
  v_label competitor.labels%ROWTYPE;
  v_playlist competitor.playlists%ROWTYPE;
  v_created_label BOOLEAN := FALSE;
  v_order INTEGER;
BEGIN
  IF p_label_mode IS NULL OR p_label_mode NOT IN ('new', 'existing')
    OR p_label_key IS NULL OR length(p_label_key) > 64
    OR p_label_key !~ '^[a-z0-9]+(_[a-z0-9]+)*$'
    OR p_playlist_key IS NULL OR length(p_playlist_key) > 64
    OR p_playlist_key !~ '^[a-z0-9]+(_[a-z0-9]+)*$'
    OR p_playlist_display_name IS NULL OR length(btrim(p_playlist_display_name)) NOT BETWEEN 1 AND 200
    OR p_spotify_playlist_id IS NULL OR p_spotify_playlist_id !~ '^[A-Za-z0-9]{22}$'
    OR p_sot_playlist_id IS NULL OR p_sot_playlist_id NOT BETWEEN 1 AND 9007199254740991
    OR p_sot_dashboard_url IS NULL
    OR p_sot_dashboard_url !~ '^https://www[.]spotontrack[.]com/dashboard/[1-9][0-9]*$'
    OR p_sot_dashboard_name IS NULL OR length(btrim(p_sot_dashboard_name)) NOT BETWEEN 1 AND 200
    OR p_min_rows IS NULL OR p_min_rows NOT BETWEEN 0 AND 100000
    OR (p_label_mode = 'new' AND (
      p_label_display_name IS NULL OR length(btrim(p_label_display_name)) NOT BETWEEN 1 AND 120
      OR (p_accent_hex IS NOT NULL AND p_accent_hex !~ '^[0-9A-Fa-f]{6}$')
    ))
  THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid competitor onboarding fields', DETAIL = 'body';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('competitor.onboard_competitor', 0));

  SELECT * INTO v_label FROM competitor.labels WHERE label_key = p_label_key FOR UPDATE;
  SELECT * INTO v_playlist FROM competitor.playlists WHERE playlist_key = p_playlist_key FOR UPDATE;

  IF v_playlist.playlist_key IS NOT NULL AND NOT v_playlist.is_active THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Playlist is inactive; reactivate it before onboarding again', DETAIL = 'playlist.playlist_key';
  END IF;

  IF v_label.label_key IS NOT NULL AND v_playlist.playlist_key IS NOT NULL
    AND v_playlist.label_key = p_label_key
    AND v_playlist.display_name = p_playlist_display_name
    AND v_playlist.spotify_playlist_id = p_spotify_playlist_id
    AND v_playlist.sot_playlist_id = p_sot_playlist_id
    AND v_playlist.sot_dashboard_url = p_sot_dashboard_url
    AND v_playlist.sot_dashboard_name = p_sot_dashboard_name
    AND v_playlist.min_rows = p_min_rows
    AND (p_label_mode = 'existing' OR (
      v_label.display_name = p_label_display_name
      AND lower(v_label.accent_hex) IS NOT DISTINCT FROM lower(p_accent_hex)
    ))
  THEN
    RETURN jsonb_build_object(
      'label_key', v_label.label_key, 'playlist_key', v_playlist.playlist_key,
      'created_label', FALSE, 'already_exists', TRUE,
      'label', to_jsonb(v_label), 'playlist', to_jsonb(v_playlist)
    );
  END IF;

  IF p_label_mode = 'existing' AND v_label.label_key IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unknown label', DETAIL = 'label.label_key';
  END IF;
  IF p_label_mode = 'new' AND v_label.label_key IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Label key already exists; choose an existing label', DETAIL = 'label.label_key';
  END IF;
  IF v_playlist.playlist_key IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Playlist key already exists with different configuration', DETAIL = 'playlist.playlist_key';
  END IF;
  IF EXISTS (SELECT 1 FROM competitor.playlists WHERE spotify_playlist_id = p_spotify_playlist_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Spotify playlist already tracked', DETAIL = 'playlist.spotify_playlist';
  END IF;
  IF EXISTS (SELECT 1 FROM competitor.playlists WHERE sot_playlist_id = p_sot_playlist_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'SpotOnTrack playlist already tracked', DETAIL = 'playlist.sot_playlist';
  END IF;
  IF EXISTS (SELECT 1 FROM competitor.playlists WHERE sot_dashboard_url = p_sot_dashboard_url) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Dashboard already used', DETAIL = 'playlist.sot_dashboard_url';
  END IF;

  IF p_label_mode = 'new' THEN
    INSERT INTO competitor.labels (label_key, display_name, accent_hex, is_active)
      VALUES (p_label_key, p_label_display_name, p_accent_hex, TRUE) RETURNING * INTO v_label;
    v_created_label := TRUE;
  ELSIF v_label.is_active = FALSE THEN
    UPDATE competitor.labels SET is_active = TRUE, updated_at = now()
      WHERE label_key = p_label_key RETURNING * INTO v_label;
  END IF;

  SELECT coalesce(max(display_order) + 1, 1) INTO v_order
    FROM competitor.playlists WHERE label_key = p_label_key;
  INSERT INTO competitor.playlists (
    playlist_key, label_key, display_name, spotify_playlist_id, sot_playlist_id,
    sot_dashboard_url, sot_dashboard_name, min_rows, display_order, is_active
  ) VALUES (
    p_playlist_key, p_label_key, p_playlist_display_name, p_spotify_playlist_id, p_sot_playlist_id,
    p_sot_dashboard_url, p_sot_dashboard_name, p_min_rows, v_order, TRUE
  ) RETURNING * INTO v_playlist;

  RETURN jsonb_build_object(
    'label_key', v_label.label_key, 'playlist_key', v_playlist.playlist_key,
    'created_label', v_created_label, 'already_exists', FALSE,
    'label', to_jsonb(v_label), 'playlist', to_jsonb(v_playlist)
  );
END;
$function$
;

REVOKE ALL ON FUNCTION competitor.onboard_competitor(text, text, text, text, text, text, text, bigint, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION competitor.onboard_competitor(text, text, text, text, text, text, text, bigint, text, text, integer) TO service_role;
