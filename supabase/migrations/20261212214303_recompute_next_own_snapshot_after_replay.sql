do $migration$
declare
  def text := pg_get_functiondef('public.spotibase_smooth_own_catchups_and_recompute(date,integer,boolean,numeric)'::regprocedure);
  old text := $old$  IF v_start IS NOT NULL THEN
    PERFORM public.spotibase_recompute_playlist_daily_stats_cascade(v_start, p_end_date);
  END IF;$old$;
  new text := $new$  IF NOT p_dry_run AND EXISTS (
    SELECT 1 FROM public.playlist_daily_stats WHERE date = p_end_date + 1
  ) THEN
    PERFORM public.spotibase_recompute_playlist_daily_stats_cascade(
      coalesce(v_start, p_end_date), p_end_date + 1
    );
  ELSIF v_start IS NOT NULL THEN
    PERFORM public.spotibase_recompute_playlist_daily_stats_cascade(v_start, p_end_date);
  END IF;$new$;
begin
  if strpos(def, old) = 0 then
    raise exception 'Expected own smoothing cascade was not found';
  end if;
  execute replace(def, old, new);
end
$migration$;
