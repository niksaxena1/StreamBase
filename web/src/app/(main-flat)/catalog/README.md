# Catalog data boundaries

Competitor artist history uses the service-role-only
`competitor.catalog_artist_series_for_label(artist_id text, label_key text, start_date date, end_date date)`.
The selected label scopes playlist memberships on each history date (inclusive
`valid_to`); `__all__` explicitly selects all active competitor playlists. Duplicate
memberships never double-count a track. Base values and manual overrides use the
existing compact-aware readers, with the compact floor applied to both.

Migration `20261128141926_competitor_artist_series_for_label.sql` is deliberately
unapplied. Deploy it before rolling out the caller. Missing RPCs surface an error;
there is no fallback to cross-label competitor totals. Public readers are unchanged.

Artist history requests retain their date bounds, use pages of at most 1,000 rows,
check exact counts, and deduplicate the cold/warm boundary. Incomplete history is
unavailable, rather than a successful partial chart. Membership pages use stable
ordering, with 200-key chunks and active-date predicates for distro lookups.

Track counts are current snapshots, never historical measurements. Own-catalog
counts come from a separate exact count, independent of the 800 loaded dropdown
choices. Recent-artist fallback discovery keeps its existing cap and pages within
it; global search remains the route to long-tail discovery.
