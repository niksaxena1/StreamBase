import type { SupabaseClient } from "@supabase/supabase-js";
import { cachedQuery } from "@/lib/supabase/cache";
import { fetchAllPages } from "@/lib/library/paging";
import { CACHE_TTL_1H } from "@/lib/constants";

type PlaylistMembershipRow = { playlist_key: string; isrc: string; valid_from: string; valid_to: string | null };

export function loadHomeAnnotationMemberships({ svc, playlistKey, startRunDate, endRunDate, isrcs }: {
  svc: SupabaseClient;
  playlistKey: string;
  startRunDate: string;
  endRunDate: string;
  isrcs: string[];
}) {
  const membershipPlaylistKeys =
    playlistKey === "all_catalog" ? (["releases", "ext"] as const) : ([playlistKey] as const);

  const membershipIsrcs = [...new Set(isrcs)].sort();
  return cachedQuery(
    async () => {
      const rows: PlaylistMembershipRow[] = [];
      for (let i = 0; i < membershipIsrcs.length; i += 200) {
        const chunk = membershipIsrcs.slice(i, i + 200);
        let batch: PlaylistMembershipRow[];
        try {
          batch = await fetchAllPages<PlaylistMembershipRow>((from, to) =>
            svc.from("playlist_memberships")
              .select("playlist_key,isrc,valid_from,valid_to")
              .in("playlist_key", [...membershipPlaylistKeys])
              .in("isrc", chunk)
              .lte("valid_from", endRunDate)
              .or(`valid_to.is.null,valid_to.gte.${startRunDate}`)
              .order("playlist_key", { ascending: true })
              .order("isrc", { ascending: true })
              .order("valid_from", { ascending: true })
              .order("valid_to", { ascending: true, nullsFirst: true })
              .range(from, to),
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : "membership page read failed";
          if (message.startsWith("Page limit reached")) {
            throw new Error(`Annotation membership data incomplete: ${message}`);
          }
          throw error;
        }
        // fetchAllPages has a 50-page safety stop: never accept a potentially truncated result.
        if (batch.length >= 50_000) throw new Error("Annotation membership data incomplete: paging safety limit reached.");
        rows.push(...batch);
      }
      return { data: rows, error: null };
    },
    `home-memberships-for-overrides-v2-${playlistKey}-${startRunDate}-${endRunDate}-${JSON.stringify(membershipIsrcs)}`,
    CACHE_TTL_1H,
  );
}
