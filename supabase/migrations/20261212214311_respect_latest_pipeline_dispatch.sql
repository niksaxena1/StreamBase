do $migration$
declare
  def text := pg_get_functiondef('ops.pipeline_tick()'::regprocedure);
  old text := $old$or (v_last_sync_status = 'started' and v_last_sync_status_at < v_now - interval '150 minutes')$old$;
  new text := $new$or (v_last_sync_status = 'started'
                  and v_last_sync_status_at >= v_last_sync_dispatch
                  and v_last_sync_status_at < v_now - interval '150 minutes')$new$;
begin
  if strpos(def, old) = 0 then
    raise exception 'Expected pipeline retry condition was not found';
  end if;
  execute replace(def, old, new);
end
$migration$;
