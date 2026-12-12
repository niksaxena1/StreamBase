create or replace function public.reorder_playlists(p_updates jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  requested_count integer;
  updated_count integer;
begin
  if jsonb_typeof(p_updates) <> 'array' then
    raise exception 'Playlist order updates must be an array';
  end if;

  select count(*), count(distinct x.playlist_key)
  into requested_count, updated_count
  from jsonb_to_recordset(p_updates) as x(playlist_key text, display_order integer);

  if requested_count <> updated_count then
    raise exception 'Playlist order updates contain a missing or duplicate key';
  end if;

  update public.playlists as p
  set display_order = x.display_order
  from jsonb_to_recordset(p_updates) as x(playlist_key text, display_order integer)
  where p.playlist_key = x.playlist_key;

  get diagnostics updated_count = row_count;
  if updated_count <> requested_count then
    raise exception 'Playlist order update did not match every playlist';
  end if;
end;
$$;

revoke all on function public.reorder_playlists(jsonb) from public, anon, authenticated;
grant execute on function public.reorder_playlists(jsonb) to service_role;
