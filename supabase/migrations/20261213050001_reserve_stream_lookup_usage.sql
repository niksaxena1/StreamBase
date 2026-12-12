create or replace function public.reserve_stream_lookup_call(
  p_usage_date date,
  p_provider text,
  p_cap integer,
  p_monthly boolean
)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_period_start date;
  v_used integer;
  v_calls integer;
begin
  if p_provider not in ('music_analytics', 'checkleakedcc', 'beat_analytics', 'music_metrics')
     or p_cap < 1 then
    raise exception 'Invalid stream lookup quota reservation';
  end if;

  v_period_start := case when p_monthly then date_trunc('month', p_usage_date)::date else p_usage_date end;
  perform pg_advisory_xact_lock(hashtextextended(
    'stream_lookup_usage:' || p_provider || ':' || v_period_start::text, 0
  ));

  select coalesce(sum(calls), 0)::integer into v_used
  from public.stream_lookup_usage
  where provider = p_provider
    and usage_date >= v_period_start
    and usage_date < case when p_monthly then (v_period_start + interval '1 month')::date
                          else v_period_start + 1 end;

  if v_used >= p_cap then
    return null;
  end if;

  insert into public.stream_lookup_usage (usage_date, provider, calls)
  values (p_usage_date, p_provider, 1)
  on conflict (usage_date, provider)
  do update set calls = public.stream_lookup_usage.calls + 1, updated_at = now()
  returning calls into v_calls;

  return v_calls;
end;
$$;

revoke all on function public.reserve_stream_lookup_call(date, text, integer, boolean) from public, anon, authenticated;
grant execute on function public.reserve_stream_lookup_call(date, text, integer, boolean) to service_role;
