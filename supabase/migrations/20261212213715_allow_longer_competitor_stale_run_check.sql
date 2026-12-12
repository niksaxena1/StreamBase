-- A cold daily check can take about 10 s, over the API default of 8 s. Same allowance as the other heavy competitor functions.
alter function competitor.spotibase_interpolate_stale_streams(date, date, integer) set statement_timeout to '30s';
