-- competitor.track_daily_streams had partitions only through 2026-11 (created 6 months ahead in May
-- and never extended), so every competitor ingest on 2026-12-01 failed with "no partition found".
-- Create the missing ones now and keep both universes 12 months ahead from a monthly job.
select competitor.ensure_track_daily_streams_partitions(12);
select public.ensure_track_daily_streams_partitions(12);
select cron.schedule('streambase-ensure-stream-partitions', '20 3 15 * *',
  $$select competitor.ensure_track_daily_streams_partitions(12), public.ensure_track_daily_streams_partitions(12)$$);
