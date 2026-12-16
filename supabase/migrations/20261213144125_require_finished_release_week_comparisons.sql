CREATE OR REPLACE FUNCTION public.home_release_week_rows(p_run_date date DEFAULT NULL::date)
 RETURNS TABLE(isrc text, name text, artist_names text[], album_image_url text, release_date date, prev_streams bigint, cur_streams bigint, reset_drop bigint, reset_run_date date, run_date date)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r date;
begin
  r := coalesce(
    p_run_date,
    (select max(s.date) from public.track_daily_streams s where s.date >= current_date - 14)
  );
  if r is null then
    return;
  end if;

  return query execute format($q$
    with x as (
      select s.date, s.isrc,
             s.streams_cumulative - lag(s.streams_cumulative) over (partition by s.isrc order by s.date) as d
      from public.track_daily_streams_effective_public s
      where s.date between %1$L::date - 14 and %1$L::date
        and s.streams_cumulative is not null
    ),
    agg as (
      select x.isrc,
             min(x.date) as first_date,
             max(x.date) as last_date,
             bool_or(x.date = %1$L::date - 7) as has_split,
             sum(greatest(x.d, 0)) filter (where x.date >  %1$L::date - 7)::bigint as cur,
             sum(greatest(x.d, 0)) filter (where x.date <= %1$L::date - 7 and x.date > %1$L::date - 14)::bigint as prev,
             sum(least(x.d, 0)) filter (where x.date > %1$L::date - 14)::bigint as neg,
             (array_agg(x.date order by x.d asc) filter (where x.d < 0 and x.date > %1$L::date - 14))[1] as neg_date
      from x
      group by x.isrc
    )
    select a.isrc, t.name, t.spotify_artist_names, t.spotify_album_image_url, t.release_date::date,
           case when coverage.complete then a.prev end, case when coverage.complete then a.cur end, nullif(a.neg, 0), a.neg_date, %1$L::date
    from agg a
    join public.tracks t on t.isrc = a.isrc
    cross join lateral (
      -- Release metadata uses the data date, two days before the snapshot date.
      select coalesce(
        a.last_date = %1$L::date
        and (a.has_split or (a.first_date > %1$L::date - 7 and t.release_date > %1$L::date - 9))
        and (a.first_date = %1$L::date - 14 or t.release_date > %1$L::date - 16),
        false
      ) as complete
    ) coverage
  $q$, r);
end
$function$
;

CREATE OR REPLACE FUNCTION public.home_release_week_tracks(p_run_date date DEFAULT NULL::date)
 RETURNS TABLE(isrc text, name text, artist_names text[], release_date date, prev_streams bigint, cur_streams bigint, reset_drop bigint, reset_run_date date, run_date date)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r date;
begin
  r := coalesce(
    p_run_date,
    (select max(s.date) from public.track_daily_streams s where s.date >= current_date - 14)
  );
  if r is null then
    return;
  end if;

  return query execute format($q$
    with x as (
      select s.date, s.isrc,
             s.streams_cumulative - lag(s.streams_cumulative) over (partition by s.isrc order by s.date) as d
      from public.track_daily_streams_effective_public s
      where s.date between %1$L::date - 14 and %1$L::date
        and s.streams_cumulative is not null
    ),
    agg as (
      select x.isrc,
             min(x.date) as first_date,
             max(x.date) as last_date,
             bool_or(x.date = %1$L::date - 7) as has_split,
             sum(greatest(x.d, 0)) filter (where x.date >  %1$L::date - 7)::bigint as cur,
             sum(greatest(x.d, 0)) filter (where x.date <= %1$L::date - 7 and x.date > %1$L::date - 14)::bigint as prev,
             sum(least(x.d, 0)) filter (where x.date > %1$L::date - 14)::bigint as neg,
             (array_agg(x.date order by x.d asc) filter (where x.d < 0 and x.date > %1$L::date - 14))[1] as neg_date
      from x
      group by x.isrc
    )
    select a.isrc, t.name, t.spotify_artist_names, t.release_date::date,
           case when coverage.complete then a.prev end, case when coverage.complete then a.cur end, nullif(a.neg, 0), a.neg_date, %1$L::date
    from agg a
    join public.tracks t on t.isrc = a.isrc
    cross join lateral (
      -- Release metadata uses the data date, two days before the snapshot date.
      select coalesce(
        a.last_date = %1$L::date
        and (a.has_split or (a.first_date > %1$L::date - 7 and t.release_date > %1$L::date - 9))
        and (a.first_date = %1$L::date - 14 or t.release_date > %1$L::date - 16),
        false
      ) as complete
    ) coverage
  $q$, r);
end
$function$
;

CREATE OR REPLACE FUNCTION competitor.release_week_summary(p_run_date date DEFAULT NULL::date)
 RETURNS TABLE(label_key text, release_date date, tracks integer, prev_streams bigint, cur_streams bigint, run_date date)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'competitor', 'public', 'pg_temp'
AS $function$
declare r date;
begin
  r := coalesce(p_run_date, (select max(i.run_date) from competitor.ingestion_runs i where i.run_date >= current_date - 14 and i.status = 'success' and i.finished_at is not null));
  if not exists (
    select 1 from competitor.ingestion_runs i
    where i.run_date = r and i.status = 'success' and i.finished_at is not null
  ) then return; end if;
  return query execute format($q$
    with x as (
      select s.date, s.isrc,
             s.streams_cumulative - lag(s.streams_cumulative) over (partition by s.isrc order by s.date) as d
      from competitor.track_daily_streams_effective_public s
      where s.date between %1$L::date - 14 and %1$L::date
        and s.streams_cumulative is not null
    ),
    agg as (
      select x.isrc,
             min(x.date) as first_date,
             max(x.date) as last_date,
             bool_or(x.date = %1$L::date - 7) as has_split,
             sum(greatest(x.d, 0)) filter (where x.date >  %1$L::date - 7)::bigint as cur,
             sum(greatest(x.d, 0)) filter (where x.date <= %1$L::date - 7 and x.date > %1$L::date - 14)::bigint as prev
      from x group by x.isrc
    ),
    lab as (
      select distinct m.isrc, p.label_key
      from competitor.playlist_memberships m
      join competitor.playlists p on p.playlist_key = m.playlist_key
      where m.valid_from <= %1$L::date
        and (m.valid_to is null or m.valid_to >= %1$L::date)
    )
    select l.label_key, t.release_date::date, count(*)::int,
           case when bool_or(coverage.complete) then coalesce(sum(a.prev) filter (where coverage.complete), 0)::bigint end,
           case when bool_or(coverage.complete) then coalesce(sum(a.cur) filter (where coverage.complete), 0)::bigint end, %1$L::date
    from agg a
    join lab l on l.isrc = a.isrc
    join competitor.tracks t on t.isrc = a.isrc
    cross join lateral (
      -- Release metadata uses the data date, two days before the snapshot date.
      select coalesce(
        a.last_date = %1$L::date
        and (a.has_split or (a.first_date > %1$L::date - 7 and t.release_date > %1$L::date - 9))
        and (a.first_date = %1$L::date - 14 or t.release_date > %1$L::date - 16),
        false
      ) as complete
    ) coverage
    group by l.label_key, t.release_date
  $q$, r);
end
$function$
;

CREATE OR REPLACE FUNCTION competitor.release_week_tracks(p_run_date date, p_label_key text, p_from date, p_to date, p_limit integer DEFAULT 100)
 RETURNS TABLE(isrc text, name text, artist_names text[], album_image_url text, release_date date, prev_streams bigint, cur_streams bigint, reset_drop bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'competitor', 'public', 'pg_temp'
AS $function$
begin
  if p_run_date is null or p_label_key is null then return; end if;
  return query execute format($q$
    with lab as (
      select distinct m.isrc
      from competitor.playlist_memberships m
      join competitor.playlists p on p.playlist_key = m.playlist_key
      join competitor.tracks t on t.isrc = m.isrc
      where m.valid_from <= %1$L::date
        and (m.valid_to is null or m.valid_to >= %1$L::date)
        and p.label_key = %2$L
        and (case when %3$L::date is null then t.release_date is null
                  else t.release_date between %3$L::date and %4$L::date end)
    ),
    x as (
      select s.date, s.isrc,
             s.streams_cumulative - lag(s.streams_cumulative) over (partition by s.isrc order by s.date) as d
      from competitor.track_daily_streams_effective_public s
      where s.date between %1$L::date - 14 and %1$L::date
        and s.streams_cumulative is not null
        and s.isrc in (select lab.isrc from lab)
    ),
    agg as (
      select x.isrc,
             min(x.date) as first_date,
             max(x.date) as last_date,
             bool_or(x.date = %1$L::date - 7) as has_split,
             sum(greatest(x.d, 0)) filter (where x.date >  %1$L::date - 7)::bigint as cur,
             sum(greatest(x.d, 0)) filter (where x.date <= %1$L::date - 7 and x.date > %1$L::date - 14)::bigint as prev,
             sum(least(x.d, 0)) filter (where x.date > %1$L::date - 14)::bigint as neg
      from x group by x.isrc
    )
    select a.isrc, t.name, t.spotify_artist_names, t.spotify_album_image_url, t.release_date::date,
           case when coverage.complete then a.prev end, case when coverage.complete then a.cur end, nullif(a.neg, 0)
    from agg a
    join competitor.tracks t on t.isrc = a.isrc
    cross join lateral (
      -- Release metadata uses the data date, two days before the snapshot date.
      select coalesce(
        a.last_date = %1$L::date
        and (a.has_split or (a.first_date > %1$L::date - 7 and t.release_date > %1$L::date - 9))
        and (a.first_date = %1$L::date - 14 or t.release_date > %1$L::date - 16),
        false
      ) as complete
    ) coverage
    order by case when coverage.complete then coalesce(a.cur, 0) - coalesce(a.prev, 0) end asc nulls last, a.isrc
    limit %5$s
  $q$, p_run_date, p_label_key, p_from, p_to, greatest(1, least(coalesce(p_limit, 100), 500)));
end
$function$
;

CREATE OR REPLACE FUNCTION competitor.refresh_release_week_summary_cache(p_run_date date DEFAULT NULL::date)
 RETURNS date
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r date;
begin
  select max(i.run_date) into r
  from competitor.ingestion_runs i
  where i.status = 'success' and i.finished_at is not null
    and (i.run_date = p_run_date or (p_run_date is null and i.run_date >= current_date - 14));
  if r is null then return null; end if;
  insert into competitor.release_week_summary_cache (run_date, rows, computed_at)
  select r, coalesce(jsonb_agg(to_jsonb(x) order by x.label_key, x.release_date), '[]'::jsonb), now()
  from competitor.release_week_summary(r) x
  on conflict (run_date) do update set rows = excluded.rows, computed_at = excluded.computed_at;
  return r;
end
$function$
;

CREATE OR REPLACE FUNCTION competitor.release_week_summary_json(p_run_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  j jsonb;
  completed_at timestamptz;
begin
  select i.finished_at into completed_at
  from competitor.ingestion_runs i
  where i.run_date = p_run_date and i.status = 'success';
  if completed_at is null then return null; end if;

  select c.rows into j from competitor.release_week_summary_cache c
  where c.run_date = p_run_date and c.computed_at >= completed_at;
  if j is not null then return j; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.label_key, x.release_date), '[]'::jsonb) into j
  from competitor.release_week_summary(p_run_date) x;
  return j;
end
$function$
;

-- Rows cached before this change count as out of date, so they are computed again with the new rules.
update competitor.release_week_summary_cache set computed_at = '-infinity';
select competitor.refresh_release_week_summary_cache();
