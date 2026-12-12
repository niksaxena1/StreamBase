CREATE OR REPLACE VIEW public.collector_daily_agg AS
 SELECT p.collector,
    s.date,
    sum(COALESCE(s.track_count, 0)) AS track_count,
    (sum(COALESCE(s.total_streams_cumulative, (0)::bigint)))::bigint AS total_streams_cumulative,
    (sum(s.daily_streams_net))::bigint AS daily_streams_net,
    sum(COALESCE(s.est_revenue_total, (0)::numeric)) AS est_revenue_total,
    sum(s.est_revenue_daily_net) AS est_revenue_daily_net,
    sum(COALESCE(s.missing_streams_track_count, 0)) AS missing_streams_track_count,
    (sum(s.daily_streams_organic))::bigint AS daily_streams_organic,
    sum(s.est_revenue_daily_organic) AS est_revenue_daily_organic
   FROM (public.playlists p
     JOIN public.playlist_daily_stats s ON ((s.playlist_key = p.playlist_key)))
  WHERE (p.collector IS NOT NULL)
  GROUP BY p.collector, s.date;

CREATE OR REPLACE VIEW public.collector_daily_compare AS
 SELECT collector,
    date,
    track_count,
    total_streams_cumulative,
    daily_streams_net,
    est_revenue_total,
    est_revenue_daily_net,
    missing_streams_track_count,
    (daily_streams_net - max(daily_streams_net) OVER yesterday) AS daily_streams_delta_yday,
    (est_revenue_daily_net - max(est_revenue_daily_net) OVER yesterday) AS est_revenue_daily_delta_yday,
    (track_count - max(track_count) OVER yesterday) AS track_count_delta_yday,
    (case when count(daily_streams_net) OVER prior_week = 7 then avg(daily_streams_net) OVER prior_week end) AS daily_streams_ma7_prev,
    (case when count(est_revenue_daily_net) OVER prior_week = 7 then avg(est_revenue_daily_net) OVER prior_week end) AS est_revenue_daily_ma7_prev,
    (case when count(track_count) OVER prior_week = 7 then avg(track_count) OVER prior_week end) AS track_count_ma7_prev,
    (((daily_streams_net)::numeric - (case when count(daily_streams_net) OVER prior_week = 7 then avg(daily_streams_net) OVER prior_week end)))::bigint AS daily_streams_delta_ma7,
    (est_revenue_daily_net - (case when count(est_revenue_daily_net) OVER prior_week = 7 then avg(est_revenue_daily_net) OVER prior_week end)) AS est_revenue_daily_delta_ma7,
    ((track_count)::numeric - (case when count(track_count) OVER prior_week = 7 then avg(track_count) OVER prior_week end)) AS track_count_delta_ma7,
    daily_streams_organic,
    est_revenue_daily_organic,
    (daily_streams_organic - max(daily_streams_organic) OVER yesterday) AS daily_streams_organic_delta_yday,
    (est_revenue_daily_organic - max(est_revenue_daily_organic) OVER yesterday) AS est_revenue_daily_organic_delta_yday,
    (case when count(daily_streams_organic) OVER prior_week = 7 then avg(daily_streams_organic) OVER prior_week end) AS daily_streams_organic_ma7_prev,
    (case when count(est_revenue_daily_organic) OVER prior_week = 7 then avg(est_revenue_daily_organic) OVER prior_week end) AS est_revenue_daily_organic_ma7_prev,
    (((daily_streams_organic)::numeric - (case when count(daily_streams_organic) OVER prior_week = 7 then avg(daily_streams_organic) OVER prior_week end)))::bigint AS daily_streams_organic_delta_ma7,
    (est_revenue_daily_organic - (case when count(est_revenue_daily_organic) OVER prior_week = 7 then avg(est_revenue_daily_organic) OVER prior_week end)) AS est_revenue_daily_organic_delta_ma7
   FROM public.collector_daily_agg
   WINDOW days AS (PARTITION BY collector ORDER BY date),
          yesterday AS (days RANGE BETWEEN interval '1 day' PRECEDING AND interval '1 day' PRECEDING),
          prior_week AS (days RANGE BETWEEN interval '7 days' PRECEDING AND interval '1 day' PRECEDING);


CREATE OR REPLACE VIEW public.collector_daily_agg_entity_playlists AS
 WITH collector_scope AS (
         SELECT 'TG'::text AS collector, 'tg_total'::text AS playlist_key
        UNION ALL
         SELECT 'PL'::text AS collector, 'p_total'::text AS playlist_key
        UNION ALL
         SELECT upper(TRIM(BOTH FROM p.collector)) AS collector, p.playlist_key
           FROM public.playlists p
          WHERE ((p.collector IS NOT NULL) AND (length(TRIM(BOTH FROM p.collector)) > 0) AND (upper(TRIM(BOTH FROM p.collector)) <> ALL (ARRAY['TG'::text, 'PL'::text])))
        )
 SELECT cs.collector,
    s.date,
    sum(COALESCE(s.track_count, 0)) AS track_count,
    (sum(COALESCE(s.total_streams_cumulative, (0)::bigint)))::bigint AS total_streams_cumulative,
    (sum(s.daily_streams_net))::bigint AS daily_streams_net,
    sum(COALESCE(s.est_revenue_total, (0)::numeric)) AS est_revenue_total,
    sum(s.est_revenue_daily_net) AS est_revenue_daily_net,
    sum(COALESCE(s.missing_streams_track_count, 0)) AS missing_streams_track_count,
    (sum(s.daily_streams_organic))::bigint AS daily_streams_organic,
    sum(s.est_revenue_daily_organic) AS est_revenue_daily_organic
   FROM (collector_scope cs
     JOIN public.playlist_daily_stats s ON ((s.playlist_key = cs.playlist_key)))
  GROUP BY cs.collector, s.date;

CREATE OR REPLACE VIEW public.collector_daily_compare_entity_playlists AS
 SELECT collector,
    date,
    track_count,
    total_streams_cumulative,
    daily_streams_net,
    est_revenue_total,
    est_revenue_daily_net,
    missing_streams_track_count,
    (daily_streams_net - max(daily_streams_net) OVER yesterday) AS daily_streams_delta_yday,
    (est_revenue_daily_net - max(est_revenue_daily_net) OVER yesterday) AS est_revenue_daily_delta_yday,
    (track_count - max(track_count) OVER yesterday) AS track_count_delta_yday,
    (case when count(daily_streams_net) OVER prior_week = 7 then avg(daily_streams_net) OVER prior_week end) AS daily_streams_ma7_prev,
    (case when count(est_revenue_daily_net) OVER prior_week = 7 then avg(est_revenue_daily_net) OVER prior_week end) AS est_revenue_daily_ma7_prev,
    (case when count(track_count) OVER prior_week = 7 then avg(track_count) OVER prior_week end) AS track_count_ma7_prev,
    (((daily_streams_net)::numeric - (case when count(daily_streams_net) OVER prior_week = 7 then avg(daily_streams_net) OVER prior_week end)))::bigint AS daily_streams_delta_ma7,
    (est_revenue_daily_net - (case when count(est_revenue_daily_net) OVER prior_week = 7 then avg(est_revenue_daily_net) OVER prior_week end)) AS est_revenue_daily_delta_ma7,
    ((track_count)::numeric - (case when count(track_count) OVER prior_week = 7 then avg(track_count) OVER prior_week end)) AS track_count_delta_ma7,
    daily_streams_organic,
    est_revenue_daily_organic,
    (daily_streams_organic - max(daily_streams_organic) OVER yesterday) AS daily_streams_organic_delta_yday,
    (est_revenue_daily_organic - max(est_revenue_daily_organic) OVER yesterday) AS est_revenue_daily_organic_delta_yday,
    (case when count(daily_streams_organic) OVER prior_week = 7 then avg(daily_streams_organic) OVER prior_week end) AS daily_streams_organic_ma7_prev,
    (case when count(est_revenue_daily_organic) OVER prior_week = 7 then avg(est_revenue_daily_organic) OVER prior_week end) AS est_revenue_daily_organic_ma7_prev,
    (((daily_streams_organic)::numeric - (case when count(daily_streams_organic) OVER prior_week = 7 then avg(daily_streams_organic) OVER prior_week end)))::bigint AS daily_streams_organic_delta_ma7,
    (est_revenue_daily_organic - (case when count(est_revenue_daily_organic) OVER prior_week = 7 then avg(est_revenue_daily_organic) OVER prior_week end)) AS est_revenue_daily_organic_delta_ma7
   FROM public.collector_daily_agg_entity_playlists
   WINDOW days AS (PARTITION BY collector ORDER BY date),
          yesterday AS (days RANGE BETWEEN interval '1 day' PRECEDING AND interval '1 day' PRECEDING),
          prior_week AS (days RANGE BETWEEN interval '7 days' PRECEDING AND interval '1 day' PRECEDING);

