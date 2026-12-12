-- Keep the current availability row and the event that explains its change in
-- one transaction. An uncertain acknowledgement is safe to retry because a
-- same-direction event is suppressed for 14 days under the same key lock.
create or replace function public.commit_spotify_market_scan(p_availability jsonb, p_events jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set statement_timeout = '120s'
as $$
declare
  v_event jsonb;
  v_latest_event text;
  v_isrc text;
  v_market text;
  v_kind text;
  v_reason text;
begin
  if jsonb_typeof(p_availability) is distinct from 'array'
     or jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'availability and events must be JSON arrays';
  end if;

  insert into public.spotify_track_market_availability (
    isrc, spotify_track_id, markets_checked, available_count, unavailable_markets,
    unavailable_reasons, relinked, first_checked_at, last_checked_at, markets_changed_at
  )
  select x.isrc, x.spotify_track_id, x.markets_checked, x.available_count, x.unavailable_markets,
         x.unavailable_reasons, x.relinked, x.first_checked_at, x.last_checked_at, x.markets_changed_at
  from jsonb_to_recordset(p_availability) as x(
    isrc text, spotify_track_id text, markets_checked integer, available_count integer,
    unavailable_markets text[], unavailable_reasons jsonb, relinked boolean,
    first_checked_at timestamptz, last_checked_at timestamptz, markets_changed_at timestamptz
  )
  on conflict (isrc) do update set
    spotify_track_id = excluded.spotify_track_id,
    markets_checked = excluded.markets_checked,
    available_count = excluded.available_count,
    unavailable_markets = excluded.unavailable_markets,
    unavailable_reasons = excluded.unavailable_reasons,
    relinked = excluded.relinked,
    first_checked_at = excluded.first_checked_at,
    last_checked_at = excluded.last_checked_at,
    markets_changed_at = excluded.markets_changed_at;

  for v_event in select value from jsonb_array_elements(p_events)
  loop
    v_isrc := v_event->>'isrc';
    v_market := v_event->>'market';
    v_kind := v_event->>'event';
    v_reason := v_event->>'reason';
    if v_isrc is null or v_market is null or v_kind not in ('lost', 'gained') then
      raise exception 'invalid Spotify market event';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(v_isrc || ':' || v_market, 0));
    select e.event into v_latest_event
    from public.spotify_track_market_events e
    where e.isrc = v_isrc and e.market = v_market and e.detected_at >= now() - interval '14 days'
    order by e.detected_at desc, e.id desc
    limit 1;

    if v_latest_event is distinct from v_kind then
      insert into public.spotify_track_market_events (isrc, market, event, reason, notified_at)
      values (v_isrc, v_market, v_kind, v_reason, null);
    end if;
  end loop;
end;
$$;

revoke all on function public.commit_spotify_market_scan(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.commit_spotify_market_scan(jsonb, jsonb) to service_role;
