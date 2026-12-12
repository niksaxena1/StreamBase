-- A function-level statement_timeout does not extend a statement that is already
-- running, so the scheduled job has to raise the limit before it calls the refresh.
-- Rebuilding the archived months takes about four minutes.
select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'streambase-catalog-artist-monthly'),
  command := $$set statement_timeout = '15min'; select public.refresh_catalog_artist_monthly(current_date)$$
);
