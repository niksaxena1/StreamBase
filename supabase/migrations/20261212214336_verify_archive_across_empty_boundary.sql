do $migration$
declare
  def text := pg_get_functiondef('ops.archive_selftest_verify(text)'::regprocedure);
  counts text := $old$v_a2 bigint := 0; v_b2 bigint := 0; v_n2 bigint := 0;$old$;
  row_total text := $old$'effective_window_rows', v_n1 + v_n2$old$;
  boundary text := $old$  execute format('select min(date) from %I.track_daily_stream_overrides where date >= $1 and date < $2', v_schema)$old$;
  fallback text := $new$  -- A valid archive can straddle a data gap. Still require a populated,
  -- matching sample inside the archive, and check the nearest compact day if present.
  if v_n1 = 0 and v_a1 = 0 and v_b1 = 0 then
    execute format('select max(date) from %s where date >= $1 and date < $2', v_live)
      into v_ov_date using v_month, v_month_end - 4;
    if v_ov_date is not null then
      execute format(v_cmp, v_view, v_live) into v_a1, v_b1, v_n1 using v_ov_date, v_ov_date + 1;
    end if;
    execute format('select min(date) from %s where date >= $1 and date < $2', v_live)
      into v_ov_date using v_month_end + 3, (v_month_end + interval '1 month')::date;
    if v_ov_date is not null then
      execute format(v_cmp, v_view, v_live) into v_a2, v_b2, v_n2 using v_ov_date, v_ov_date + 1;
      v_a1 := v_a1 + v_a2;
      v_b1 := v_b1 + v_b2;
      v_gap_rows := v_n2;
      v_a2 := 0; v_b2 := 0; v_n2 := 0;
    end if;
  end if;
  execute format('select min(date) from %I.track_daily_stream_overrides where date >= $1 and date < $2', v_schema)$new$;
begin
  if strpos(def, boundary) = 0 or strpos(def, counts) = 0 or strpos(def, row_total) = 0 then
    raise exception 'Expected archive self-test boundary check was not found';
  end if;
  def := replace(def, counts, counts || ' v_gap_rows bigint := 0;');
  def := replace(def, row_total, row_total || ' + v_gap_rows');
  execute replace(def, boundary, fallback);
end
$migration$;
