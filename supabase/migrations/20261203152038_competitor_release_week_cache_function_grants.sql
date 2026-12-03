-- Service role only for the release-week cache functions (follow-up to 20261203152003).
revoke execute on function competitor.refresh_release_week_summary_cache(date) from public, anon, authenticated;
revoke execute on function competitor.release_week_summary_json(date) from public, anon, authenticated;
