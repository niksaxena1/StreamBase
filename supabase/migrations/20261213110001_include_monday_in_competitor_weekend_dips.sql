CREATE OR REPLACE FUNCTION competitor.home_track_weekend_dips(p_min_weekday_avg numeric DEFAULT 0, p_anchor_snapshot_date date DEFAULT NULL::date, p_label_key text DEFAULT NULL::text)
 RETURNS TABLE(isrc text, name text, album_image_url text, artist_name text, weekday_avg numeric, sat_streams bigint, sun_streams bigint, sat_dip_pct numeric, sun_dip_pct numeric, avg_dip_pct numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'competitor', 'public'
 SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_arr text[];
  v_hi date;
  v_lo date;
  v_d date;
  v_sun date;
BEGIN
  v_arr := ARRAY(
    SELECT DISTINCT sm.isrc
    FROM competitor.playlist_memberships sm
    JOIN competitor.playlists sp ON sp.playlist_key = sm.playlist_key
    WHERE sp.is_active AND (p_label_key IS NULL OR sp.label_key = p_label_key)
  );
  v_hi := GREATEST((SELECT max(b.date) FROM competitor.track_daily_streams b),
                   (SELECT max(o.date) FROM competitor.track_daily_stream_overrides_all o));
  v_lo := LEAST((SELECT LEAST(min(b.date), (SELECT min(m.month) FROM competitor.track_streams_monthly m)) FROM competitor.track_daily_streams b),
                (SELECT min(o.date) FROM competitor.track_daily_stream_overrides_all o));
  IF v_hi IS NULL OR v_lo IS NULL THEN RETURN; END IF;
  v_hi := LEAST(COALESCE(p_anchor_snapshot_date, '9999-12-31'::date), v_hi);
  FOR v_d IN
    SELECT g::date FROM generate_series(v_hi::timestamp, v_lo::timestamp, interval '-1 day') g
    WHERE EXTRACT(DOW FROM g) = 0
  LOOP
    IF EXISTS (
         SELECT 1 FROM competitor.track_daily_streams_all b
         WHERE b.date = v_d AND b.isrc = ANY (v_arr)
           AND EXISTS (SELECT 1 FROM competitor.playlist_memberships sm JOIN competitor.playlists sp ON sp.playlist_key = sm.playlist_key WHERE sm.isrc = b.isrc AND sp.is_active AND (p_label_key IS NULL OR sp.label_key = p_label_key) AND sm.valid_from <= b.date AND (sm.valid_to IS NULL OR sm.valid_to >= b.date)))
       OR EXISTS (
         SELECT 1 FROM competitor.track_daily_stream_overrides_all o
         WHERE o.date = v_d AND o.isrc = ANY (v_arr)
           AND EXISTS (SELECT 1 FROM competitor.playlist_memberships sm JOIN competitor.playlists sp ON sp.playlist_key = sm.playlist_key WHERE sm.isrc = o.isrc AND sp.is_active AND (p_label_key IS NULL OR sp.label_key = p_label_key) AND sm.valid_from <= o.date AND (sm.valid_to IS NULL OR sm.valid_to >= o.date)))
    THEN
      v_sun := v_d;
      EXIT;
    END IF;
  END LOOP;
  IF v_sun IS NULL THEN RETURN; END IF;

  RETURN QUERY EXECUTE $q$
  WITH dates AS (
    SELECT
      w.sun_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '1 day')::date AS sat_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '6 days')::date AS mon_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '5 days')::date AS tue_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '4 days')::date AS wed_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '3 days')::date AS thu_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '2 days')::date AS fri_snapshot_date
    FROM (SELECT $3::date AS sun_snapshot_date) w
  ),
  mem AS MATERIALIZED (
    SELECT sm.isrc, sm.valid_from, sm.valid_to
    FROM competitor.playlist_memberships sm
    JOIN competitor.playlists sp ON sp.playlist_key = sm.playlist_key
    WHERE sp.is_active AND ($5::text IS NULL OR sp.label_key = $5::text)
  ),
  eff AS (
    SELECT COALESCE(o.date, b.date) AS date,
           COALESCE(o.isrc, b.isrc) AS isrc,
           CASE WHEN o.isrc IS NOT NULL THEN o.v ELSE b.streams_cumulative END AS streams_cumulative
    FROM (SELECT x.date, x.isrc, x.streams_cumulative FROM competitor.track_daily_streams_all x
          WHERE x.isrc = ANY ($1) AND x.date >= $2 AND x.date <= $3) b
    FULL JOIN (SELECT y.date, y.isrc, y.streams_cumulative_override AS v FROM competitor.track_daily_stream_overrides_all y
               WHERE y.isrc = ANY ($1) AND y.date >= $2 AND y.date <= $3) o
      ON o.date = b.date AND o.isrc = b.isrc
  ),
  base AS (
    SELECT s.date::date AS date, s.isrc::text AS isrc, COALESCE(s.streams_cumulative, 0)::bigint AS streams_cumulative
    FROM eff s
    WHERE EXISTS (SELECT 1 FROM mem m WHERE m.isrc = s.isrc AND m.valid_from <= s.date AND (m.valid_to IS NULL OR m.valid_to >= s.date))
  ),
  daily AS (
    SELECT cur.date, cur.isrc,
      CASE WHEN prev.streams_cumulative IS NULL THEN NULL ELSE (cur.streams_cumulative - prev.streams_cumulative)::bigint END AS daily_streams
    FROM base cur
    LEFT JOIN base prev ON prev.isrc = cur.isrc AND prev.date = (cur.date - INTERVAL '1 day')::date
  ),
  pivot AS (
    SELECT
      dly.isrc,
      MAX(CASE WHEN dly.date = d.mon_snapshot_date THEN dly.daily_streams END) AS mon_streams,
      MAX(CASE WHEN dly.date = d.tue_snapshot_date THEN dly.daily_streams END) AS tue_streams,
      MAX(CASE WHEN dly.date = d.wed_snapshot_date THEN dly.daily_streams END) AS wed_streams,
      MAX(CASE WHEN dly.date = d.thu_snapshot_date THEN dly.daily_streams END) AS thu_streams,
      MAX(CASE WHEN dly.date = d.fri_snapshot_date THEN dly.daily_streams END) AS fri_streams,
      MAX(CASE WHEN dly.date = d.sat_snapshot_date THEN dly.daily_streams END) AS sat_streams,
      MAX(CASE WHEN dly.date = d.sun_snapshot_date THEN dly.daily_streams END) AS sun_streams
    FROM daily dly
    JOIN dates d ON TRUE
    GROUP BY dly.isrc
  ),
  with_avg AS (
    SELECT
      p.*,
      ((CASE WHEN p.mon_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.tue_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.wed_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.thu_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.fri_streams IS NULL THEN 0 ELSE 1 END)) AS valid_weekday_count,
      ((CASE WHEN p.mon_streams IS NULL THEN 0 ELSE p.mon_streams END) + (CASE WHEN p.tue_streams IS NULL THEN 0 ELSE p.tue_streams END) + (CASE WHEN p.wed_streams IS NULL THEN 0 ELSE p.wed_streams END) + (CASE WHEN p.thu_streams IS NULL THEN 0 ELSE p.thu_streams END) + (CASE WHEN p.fri_streams IS NULL THEN 0 ELSE p.fri_streams END))::numeric
      / NULLIF(((CASE WHEN p.mon_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.tue_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.wed_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.thu_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.fri_streams IS NULL THEN 0 ELSE 1 END)), 0) AS weekday_avg
    FROM pivot p
  ),
  with_dips AS (
    SELECT w.isrc, w.weekday_avg, w.sat_streams, w.sun_streams,
      CASE WHEN w.weekday_avg > 0 AND w.sat_streams IS NOT NULL THEN ((w.sat_streams::numeric - w.weekday_avg) / w.weekday_avg) * 100 ELSE NULL END AS sat_dip_pct,
      CASE WHEN w.weekday_avg > 0 AND w.sun_streams IS NOT NULL THEN ((w.sun_streams::numeric - w.weekday_avg) / w.weekday_avg) * 100 ELSE NULL END AS sun_dip_pct
    FROM with_avg w
    WHERE w.valid_weekday_count >= 3 AND w.weekday_avg >= $4
  )
  SELECT
    d.isrc,
    COALESCE(t.name, d.isrc)::text AS name,
    t.spotify_album_image_url::text AS album_image_url,
    COALESCE(t.spotify_artist_names[1], NULL)::text AS artist_name,
    ROUND(d.weekday_avg)::numeric AS weekday_avg,
    d.sat_streams,
    d.sun_streams,
    ROUND(d.sat_dip_pct, 1)::numeric AS sat_dip_pct,
    ROUND(d.sun_dip_pct, 1)::numeric AS sun_dip_pct,
    ROUND((COALESCE(d.sat_dip_pct, 0) + COALESCE(d.sun_dip_pct, 0)) / NULLIF((CASE WHEN d.sat_dip_pct IS NULL THEN 0 ELSE 1 END) + (CASE WHEN d.sun_dip_pct IS NULL THEN 0 ELSE 1 END), 0), 1)::numeric AS avg_dip_pct
  FROM with_dips d
  JOIN competitor.tracks t ON t.isrc = d.isrc
  ORDER BY avg_dip_pct ASC NULLS LAST
  $q$ USING v_arr, v_sun - 7, v_sun, p_min_weekday_avg, p_label_key;
END;
$function$
;

CREATE OR REPLACE FUNCTION competitor.home_artist_weekend_dips(p_min_weekday_avg numeric DEFAULT 0, p_anchor_snapshot_date date DEFAULT NULL::date, p_label_key text DEFAULT NULL::text)
 RETURNS TABLE(artist_id text, artist_name text, image_url text, track_count bigint, weekday_avg numeric, sat_streams bigint, sun_streams bigint, sat_dip_pct numeric, sun_dip_pct numeric, avg_dip_pct numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'competitor', 'public'
 SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_arr text[];
  v_hi date;
  v_lo date;
  v_d date;
  v_sun date;
BEGIN
  v_arr := ARRAY(
    SELECT DISTINCT sm.isrc
    FROM competitor.playlist_memberships sm
    JOIN competitor.playlists sp ON sp.playlist_key = sm.playlist_key
    WHERE sp.is_active AND (p_label_key IS NULL OR sp.label_key = p_label_key)
  );
  v_hi := GREATEST((SELECT max(b.date) FROM competitor.track_daily_streams b),
                   (SELECT max(o.date) FROM competitor.track_daily_stream_overrides_all o));
  v_lo := LEAST((SELECT LEAST(min(b.date), (SELECT min(m.month) FROM competitor.track_streams_monthly m)) FROM competitor.track_daily_streams b),
                (SELECT min(o.date) FROM competitor.track_daily_stream_overrides_all o));
  IF v_hi IS NULL OR v_lo IS NULL THEN RETURN; END IF;
  v_hi := LEAST(COALESCE(p_anchor_snapshot_date, '9999-12-31'::date), v_hi);
  FOR v_d IN
    SELECT g::date FROM generate_series(v_hi::timestamp, v_lo::timestamp, interval '-1 day') g
    WHERE EXTRACT(DOW FROM g) = 0
  LOOP
    IF EXISTS (
         SELECT 1 FROM competitor.track_daily_streams_all b
         WHERE b.date = v_d AND b.isrc = ANY (v_arr)
           AND EXISTS (SELECT 1 FROM competitor.playlist_memberships sm JOIN competitor.playlists sp ON sp.playlist_key = sm.playlist_key WHERE sm.isrc = b.isrc AND sp.is_active AND (p_label_key IS NULL OR sp.label_key = p_label_key) AND sm.valid_from <= b.date AND (sm.valid_to IS NULL OR sm.valid_to >= b.date)))
       OR EXISTS (
         SELECT 1 FROM competitor.track_daily_stream_overrides_all o
         WHERE o.date = v_d AND o.isrc = ANY (v_arr)
           AND EXISTS (SELECT 1 FROM competitor.playlist_memberships sm JOIN competitor.playlists sp ON sp.playlist_key = sm.playlist_key WHERE sm.isrc = o.isrc AND sp.is_active AND (p_label_key IS NULL OR sp.label_key = p_label_key) AND sm.valid_from <= o.date AND (sm.valid_to IS NULL OR sm.valid_to >= o.date)))
    THEN
      v_sun := v_d;
      EXIT;
    END IF;
  END LOOP;
  IF v_sun IS NULL THEN RETURN; END IF;

  RETURN QUERY EXECUTE $q$
  WITH dates AS (
    SELECT
      w.sun_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '1 day')::date AS sat_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '6 days')::date AS mon_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '5 days')::date AS tue_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '4 days')::date AS wed_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '3 days')::date AS thu_snapshot_date,
      (w.sun_snapshot_date - INTERVAL '2 days')::date AS fri_snapshot_date
    FROM (SELECT $3::date AS sun_snapshot_date) w
  ),
  mem AS MATERIALIZED (
    SELECT sm.isrc, sm.valid_from, sm.valid_to
    FROM competitor.playlist_memberships sm
    JOIN competitor.playlists sp ON sp.playlist_key = sm.playlist_key
    WHERE sp.is_active AND ($5::text IS NULL OR sp.label_key = $5::text)
  ),
  eff AS (
    SELECT COALESCE(o.date, b.date) AS date,
           COALESCE(o.isrc, b.isrc) AS isrc,
           CASE WHEN o.isrc IS NOT NULL THEN o.v ELSE b.streams_cumulative END AS streams_cumulative
    FROM (SELECT x.date, x.isrc, x.streams_cumulative FROM competitor.track_daily_streams_all x
          WHERE x.isrc = ANY ($1) AND x.date >= $2 AND x.date <= $3) b
    FULL JOIN (SELECT y.date, y.isrc, y.streams_cumulative_override AS v FROM competitor.track_daily_stream_overrides_all y
               WHERE y.isrc = ANY ($1) AND y.date >= $2 AND y.date <= $3) o
      ON o.date = b.date AND o.isrc = b.isrc
  ),
  base AS (
    SELECT s.date::date AS date, s.isrc::text AS isrc, COALESCE(s.streams_cumulative, 0)::bigint AS streams_cumulative
    FROM eff s
    WHERE EXISTS (SELECT 1 FROM mem m WHERE m.isrc = s.isrc AND m.valid_from <= s.date AND (m.valid_to IS NULL OR m.valid_to >= s.date))
  ),
  daily AS (
    SELECT cur.date, cur.isrc,
      CASE WHEN prev.streams_cumulative IS NULL THEN NULL ELSE (cur.streams_cumulative - prev.streams_cumulative)::bigint END AS daily_streams
    FROM base cur
    LEFT JOIN base prev ON prev.isrc = cur.isrc AND prev.date = (cur.date - INTERVAL '1 day')::date
  ),
  artist_day AS (
    SELECT au.artist_id::text AS artist_id, au.artist_name::text AS artist_name, dly.date,
      SUM(COALESCE(dly.daily_streams, 0))::bigint AS day_streams
    FROM daily dly
    JOIN competitor.tracks t ON t.isrc = dly.isrc
    JOIN LATERAL UNNEST(t.spotify_artist_ids, t.spotify_artist_names) AS au(artist_id, artist_name) ON TRUE
    WHERE dly.daily_streams IS NOT NULL
    GROUP BY au.artist_id, au.artist_name, dly.date
  ),
  artist_tracks AS (
    SELECT au.artist_id::text AS artist_id, COUNT(DISTINCT dly.isrc)::bigint AS track_count
    FROM daily dly
    JOIN competitor.tracks t ON t.isrc = dly.isrc
    JOIN LATERAL UNNEST(t.spotify_artist_ids) AS au(artist_id) ON TRUE
    WHERE dly.daily_streams IS NOT NULL
    GROUP BY au.artist_id
  ),
  pivot AS (
    SELECT
      ad.artist_id,
      MAX(ad.artist_name) AS artist_name,
      COALESCE(at.track_count, 0) AS track_count,
      MAX(CASE WHEN ad.date = d.mon_snapshot_date THEN ad.day_streams END) AS mon_streams,
      MAX(CASE WHEN ad.date = d.tue_snapshot_date THEN ad.day_streams END) AS tue_streams,
      MAX(CASE WHEN ad.date = d.wed_snapshot_date THEN ad.day_streams END) AS wed_streams,
      MAX(CASE WHEN ad.date = d.thu_snapshot_date THEN ad.day_streams END) AS thu_streams,
      MAX(CASE WHEN ad.date = d.fri_snapshot_date THEN ad.day_streams END) AS fri_streams,
      MAX(CASE WHEN ad.date = d.sat_snapshot_date THEN ad.day_streams END) AS sat_streams,
      MAX(CASE WHEN ad.date = d.sun_snapshot_date THEN ad.day_streams END) AS sun_streams
    FROM artist_day ad
    JOIN dates d ON TRUE
    LEFT JOIN artist_tracks at ON at.artist_id = ad.artist_id
    GROUP BY ad.artist_id, at.track_count
  ),
  with_avg AS (
    SELECT
      p.*,
      ((CASE WHEN p.mon_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.tue_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.wed_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.thu_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.fri_streams IS NULL THEN 0 ELSE 1 END)) AS valid_weekday_count,
      ((CASE WHEN p.mon_streams IS NULL THEN 0 ELSE p.mon_streams END) + (CASE WHEN p.tue_streams IS NULL THEN 0 ELSE p.tue_streams END) + (CASE WHEN p.wed_streams IS NULL THEN 0 ELSE p.wed_streams END) + (CASE WHEN p.thu_streams IS NULL THEN 0 ELSE p.thu_streams END) + (CASE WHEN p.fri_streams IS NULL THEN 0 ELSE p.fri_streams END))::numeric
      / NULLIF(((CASE WHEN p.mon_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.tue_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.wed_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.thu_streams IS NULL THEN 0 ELSE 1 END) + (CASE WHEN p.fri_streams IS NULL THEN 0 ELSE 1 END)), 0) AS weekday_avg
    FROM pivot p
  ),
  with_dips AS (
    SELECT w.artist_id, w.artist_name, w.track_count, w.weekday_avg, w.sat_streams, w.sun_streams,
      CASE WHEN w.weekday_avg > 0 AND w.sat_streams IS NOT NULL THEN ((w.sat_streams::numeric - w.weekday_avg) / w.weekday_avg) * 100 ELSE NULL END AS sat_dip_pct,
      CASE WHEN w.weekday_avg > 0 AND w.sun_streams IS NOT NULL THEN ((w.sun_streams::numeric - w.weekday_avg) / w.weekday_avg) * 100 ELSE NULL END AS sun_dip_pct
    FROM with_avg w
    WHERE w.valid_weekday_count >= 3 AND w.weekday_avg >= $4
  )
  SELECT
    d.artist_id,
    d.artist_name,
    NULL::text AS image_url,
    d.track_count,
    ROUND(d.weekday_avg)::numeric AS weekday_avg,
    d.sat_streams,
    d.sun_streams,
    ROUND(d.sat_dip_pct, 1)::numeric AS sat_dip_pct,
    ROUND(d.sun_dip_pct, 1)::numeric AS sun_dip_pct,
    ROUND((COALESCE(d.sat_dip_pct, 0) + COALESCE(d.sun_dip_pct, 0)) / NULLIF((CASE WHEN d.sat_dip_pct IS NULL THEN 0 ELSE 1 END) + (CASE WHEN d.sun_dip_pct IS NULL THEN 0 ELSE 1 END), 0), 1)::numeric AS avg_dip_pct
  FROM with_dips d
  ORDER BY avg_dip_pct ASC NULLS LAST
  $q$ USING v_arr, v_sun - 7, v_sun, p_min_weekday_avg, p_label_key;
END;
$function$
;

