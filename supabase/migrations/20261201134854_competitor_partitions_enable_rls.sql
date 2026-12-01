-- New competitor partitions were created without row level security while anon/authenticated
-- hold SELECT on them (the November partition had RLS on, no policies). Make the function
-- enable RLS on every partition it ensures, and fix the ones created today.
CREATE OR REPLACE FUNCTION competitor.ensure_track_daily_streams_partitions(months_ahead INTEGER DEFAULT 6)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  m DATE;
  partition_name TEXT;
BEGIN
  FOR m IN
    SELECT generate_series(
      date_trunc('month', CURRENT_DATE)::date,
      (date_trunc('month', CURRENT_DATE) + make_interval(months => GREATEST(months_ahead, 0)))::date,
      INTERVAL '1 month'
    )::date
  LOOP
    partition_name := 'track_daily_streams_y' || to_char(m, 'YYYY') || 'm' || to_char(m, 'MM');
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS competitor.%I PARTITION OF competitor.track_daily_streams FOR VALUES FROM (%L) TO (%L)',
      partition_name,
      m,
      (m + INTERVAL '1 month')::date
    );
    EXECUTE format('ALTER TABLE competitor.%I ENABLE ROW LEVEL SECURITY', partition_name);
  END LOOP;
END;
$fn$;

select competitor.ensure_track_daily_streams_partitions(12);
