-- Rebuilding the archived months for every artist in one pass needed more than 500 MB
-- of temporary tables. Work through 100 artists at a time and reuse the same tables:
-- TRUNCATE on a table created in the same transaction frees its space immediately.

create or replace function public._catalog_artist_monthly_store(p_tbl text)
returns integer
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
declare n integer;
begin
  -- A caller that reuses its table across batches already has the index.
  if not exists (select 1 from pg_index where indrelid = to_regclass(p_tbl)) then
    execute format('create index on %I (artist, date)', p_tbl);
  end if;
  execute format($f$
    with g as (select distinct o.artist, date_trunc('month', o.date)::date as m from %1$I o), ins as (
      insert into public.catalog_artist_monthly as t (artist_id, month, vals, computed_at)
      select g.artist, g.m,
             array(
               select (select x.v from %1$I x where x.artist = g.artist and x.date = g.m + (d - 1))
               from generate_series(1, (extract(day from (g.m + interval '1 month' - interval '1 day')))::int) d
               order by d),
             now()
      from g
      on conflict (artist_id, month) do update set vals = excluded.vals, computed_at = excluded.computed_at
      returning 1)
    select count(*) from ins$f$, p_tbl) into n;
  return n;
end $function$;

create or replace function public.catalog_artist_monthly_refresh_cold(p_artists text[] default null)
returns integer
language plpgsql
set search_path to 'public', 'pg_temp'
set statement_timeout to '600s'
as $function$
declare
  cf date := public.stream_compact_from();
  n integer := 0;
  batch text[];
begin
  if cf is null then return 0; end if;
  create temp table _cam_pts (artist text, date date, isrc text, v bigint) on commit drop;
  create index on _cam_pts (artist, isrc, date);
  create temp table _cam_out_c (artist text, date date, v bigint) on commit drop;

  for batch in
    select array_agg(q.artist order by q.artist)
    from (
      select s.artist, (row_number() over (order by s.artist) - 1) / 100 as b
      from (
        select distinct a.artist
        from public.tracks t cross join lateral unnest(t.spotify_artist_ids) as a(artist)
        where p_artists is null or a.artist = any (p_artists)
      ) s
    ) q
    group by q.b
    order by q.b
  loop
    truncate _cam_pts, _cam_out_c;
    insert into _cam_pts (artist, date, isrc, v)
    select x.artist, c.date, c.isrc, c.streams_cumulative
    from (
      select a.artist, array_agg(distinct t.isrc) as arr
      from public.tracks t cross join lateral unnest(t.spotify_artist_ids) as a(artist)
      where a.artist = any (batch)
      group by a.artist
    ) x
    cross join lateral public.stream_cold_range(date '2000-01-01', cf - 1, x.arr) c;
    analyze _cam_pts;

    insert into _cam_out_c (artist, date, v)
    with dates as (select distinct p.artist, p.date from _cam_pts p),
    firsts as (select p.artist, p.isrc, min(p.date) as f from _cam_pts p group by p.artist, p.isrc),
    grid as (
      select d.artist, d.date, f.isrc, p.v
      from dates d
      join firsts f on f.artist = d.artist and d.date >= f.f
      left join _cam_pts p on p.artist = d.artist and p.isrc = f.isrc and p.date = d.date
    ),
    g1 as (select g.*, count(g.v) over (partition by g.artist, g.isrc order by g.date) as grp from grid g),
    g2 as (
      select g1.artist, g1.date, g1.isrc,
             coalesce(g1.v, max(g1.v) over (partition by g1.artist, g1.isrc, g1.grp)) as fv,
             g1.date - min(g1.date) over (partition by g1.artist, g1.isrc, g1.grp) as lag_days
      from g1
    )
    select g2.artist, g2.date, sum(g2.fv)::bigint
    from g2 where g2.fv is not null and g2.lag_days <= 7
    group by g2.artist, g2.date;
    analyze _cam_out_c;

    delete from public.catalog_artist_monthly m
    where m.month < cf and m.artist_id = any (batch)
      and not exists (
        select 1 from _cam_out_c o
        where o.artist = m.artist_id and o.date >= m.month and o.date < m.month + interval '1 month'
      );
    n := n + public._catalog_artist_monthly_store('_cam_out_c');
  end loop;

  -- Artists that no longer have any tracks.
  delete from public.catalog_artist_monthly m
  where m.month < cf and (p_artists is null or m.artist_id = any (p_artists))
    and not exists (select 1 from public.tracks t where t.spotify_artist_ids @> array[m.artist_id]);

  return n;
end $function$;
