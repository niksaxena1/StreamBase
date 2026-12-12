create or replace function playlist_watch.save_alert_rule(
  p_rule_id bigint,
  p_user_id uuid,
  p_recipient_email text,
  p_rule_name text,
  p_is_active boolean,
  p_min_absolute_jump bigint,
  p_min_percent_jump numeric,
  p_comparison_window_days integer,
  p_playlist_ids text[]
)
returns jsonb
language plpgsql
security definer
set search_path = playlist_watch, pg_temp
as $$
declare
  v_rule playlist_watch.alert_rules%rowtype;
  v_playlist_id text;
begin
  if p_rule_id is null then
    insert into playlist_watch.alert_rules (
      user_id, recipient_email, rule_name, is_active,
      min_absolute_jump, min_percent_jump, comparison_window_days
    ) values (
      p_user_id, p_recipient_email, p_rule_name, p_is_active,
      p_min_absolute_jump, p_min_percent_jump, p_comparison_window_days
    ) returning * into v_rule;
  else
    select * into v_rule
    from playlist_watch.alert_rules
    where id = p_rule_id and user_id = p_user_id
    for update;

    if not found then
      raise exception 'alert rule not found' using errcode = 'P0002';
    end if;

    update playlist_watch.alert_rules
    set recipient_email = p_recipient_email,
        rule_name = p_rule_name,
        is_active = p_is_active,
        min_absolute_jump = p_min_absolute_jump,
        min_percent_jump = p_min_percent_jump,
        comparison_window_days = p_comparison_window_days
    where id = p_rule_id and user_id = p_user_id
    returning * into v_rule;

    delete from playlist_watch.alert_rule_playlists where rule_id = p_rule_id;
  end if;

  foreach v_playlist_id in array coalesce(p_playlist_ids, array[]::text[]) loop
    insert into playlist_watch.alert_rule_playlists (rule_id, spotify_playlist_id)
    values (v_rule.id, v_playlist_id);
  end loop;

  return to_jsonb(v_rule);
end;
$$;

revoke all on function playlist_watch.save_alert_rule(bigint, uuid, text, text, boolean, bigint, numeric, integer, text[]) from public, anon, authenticated;
grant execute on function playlist_watch.save_alert_rule(bigint, uuid, text, text, boolean, bigint, numeric, integer, text[]) to service_role;

alter table playlist_watch.alert_events drop constraint if exists alert_events_status_check;
alter table playlist_watch.alert_events
  add constraint alert_events_status_check check (status in ('sent', 'failed', 'sending'));
