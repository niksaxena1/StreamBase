-- Callers that are not signed in keep only the shared views the companion app depends on, plus the
-- helpers those views call. Everything else in public and competitor is closed to them.
-- Signed-in users and service_role keep exactly what they had (verified before and after).
do $$
declare
  shared_views constant text[] := array[
    'track_daily_streams_effective_public', 'playlist_memberships_public', 'playlists_public',
    'playlists_with_latest_stats_public', 'tracks_public', 'playlist_daily_stats_public',
    'legacy_catalog_daily_stats_public', 'collector_daily_agg_public'];
  shared_functions constant text[] := array[
    'get_chart_week_highlight_day_for_email(text)', 'stream_compact_from()', 'stream_history_hot_from()'];
  r record;
begin
  for r in
    select c.oid::regclass as rel, c.relname
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and c.relowner = 'postgres'::regrole
  loop
    execute format('revoke all on %s from anon', r.rel);
    if r.relname = any (shared_views) then
      execute format('grant select on %s to anon', r.rel);
    end if;
  end loop;

  for r in
    select p.oid::regprocedure as fn, p.prokind
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proowner = 'postgres'::regrole
      and has_function_privilege('anon', p.oid, 'execute')
      and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    if r.fn::text <> all (shared_functions) then
      -- PUBLIC was the only source of access for some roles, so name the ones that keep it.
      execute format('grant execute on routine %s to authenticated, service_role, claw_spotibase_readonly', r.fn);
      execute format('revoke execute on routine %s from public, anon', r.fn);
    end if;
  end loop;
end
$$;

revoke all on all sequences in schema public from anon;

-- Competitor data is never read anonymously.
revoke all on all tables in schema competitor from anon;
revoke usage on schema competitor from anon;

-- New tables, views and sequences start closed to anonymous callers.
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
