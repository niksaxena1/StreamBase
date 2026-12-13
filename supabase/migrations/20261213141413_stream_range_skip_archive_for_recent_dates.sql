-- The ingest's one-day lookup (track_daily_streams_range for yesterday) timed out on 13 Dec 2026.
-- PostgREST runs it as a prepared statement; with a generic plan the archive branch cannot be pruned
-- (its date filter is ops.iso_date(d) on the R2 foreign table, which never pushes down), so every call
-- scanned the whole R2 archive. plpgsql IF gates mean the archive and the compact table are only read
-- when the requested range actually reaches them. Same signatures, columns and results.

create or replace function public.track_daily_streams_range(p_start date, p_end date, p_isrcs text[] default null::text[])
returns table(date date, isrc text, streams_cumulative bigint)
language plpgsql
stable parallel safe
as $function$
declare
  v_hot_from date := public.stream_history_hot_from();
  v_compact_from date := public.stream_compact_from();
begin
  if p_end >= v_hot_from then
    return query
      select t.date, t.isrc, t.streams_cumulative
      from public.track_daily_streams t
      where t.date >= greatest(p_start, v_hot_from)
        and t.date <= p_end
        and (p_isrcs is null or t.isrc = any (p_isrcs));
  end if;

  if p_start < v_hot_from then
    return query
      select (m.month + (u.d - 1)::int) as date, m.isrc, u.v
      from public.track_streams_monthly m
      cross join lateral unnest(m.vals) with ordinality as u(v, d)
      where m.month >= date_trunc('month', p_start)::date
        and m.month <= p_end
        and m.month < v_hot_from
        and (p_isrcs is null or m.isrc = any (p_isrcs))
        and u.v is not null
        and (m.month + (u.d - 1)::int) between p_start and p_end;
  end if;

  if p_start < v_compact_from then
    return query
      select a.date, a.isrc, a.streams_cumulative
      from public.track_daily_streams_archive a
      where a.date >= p_start and a.date <= p_end
        and a.date < v_compact_from
        and (p_isrcs is null or a.isrc = any (p_isrcs));
  end if;
end;
$function$;

create or replace function public.track_daily_streams_range_isrcs(p_start date, p_end date, p_isrcs text[])
returns table(date date, isrc text, streams_cumulative bigint)
language plpgsql
stable parallel safe
as $function$
declare
  v_hot_from date := public.stream_history_hot_from();
  v_compact_from date := public.stream_compact_from();
begin
  if p_end >= v_hot_from then
    return query
      select t.date, t.isrc, t.streams_cumulative
      from public.track_daily_streams t
      where t.isrc = any (p_isrcs)
        and t.date >= greatest(p_start, v_hot_from)
        and t.date <= p_end;
  end if;

  if p_start < v_hot_from then
    return query
      select (m.month + (u.d - 1)::int) as date, m.isrc, u.v
      from public.track_streams_monthly m
      cross join lateral unnest(m.vals) with ordinality as u(v, d)
      where m.isrc = any (p_isrcs)
        and m.month >= date_trunc('month', p_start)::date
        and m.month <= p_end
        and m.month < v_hot_from
        and u.v is not null
        and (m.month + (u.d - 1)::int) between p_start and p_end;
  end if;

  if p_start < v_compact_from then
    return query
      select a.date, a.isrc, a.streams_cumulative
      from public.track_daily_streams_archive a
      where a.isrc = any (p_isrcs)
        and a.date >= p_start and a.date <= p_end
        and a.date < v_compact_from;
  end if;
end;
$function$;
