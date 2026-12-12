import { networkArtistIds, networkSelectionSizeError, withNetworkAnalytics } from "@/lib/network/networkAnalytics.server";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseService } from "@/lib/supabase/service";
import { apiJsonErr, apiJsonOk, readJsonBody, requireAdmin } from "@/lib/api/server";
import { fetchPagesUpTo } from "@/lib/library/paging";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_LIMIT = 8000;

export async function POST(req: Request) {
  const sb = await supabaseServer();
  const auth = await requireAdmin(sb);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = (parsed.body ?? {}) as Record<string, unknown>;
  const artistIds = networkArtistIds(body.artistIds);
  const offset = typeof body.offset === "number" && Number.isSafeInteger(body.offset)
    ? Math.max(0, body.offset) : 0;
  const sizeError = networkSelectionSizeError(artistIds);
  if (sizeError) return apiJsonErr(sizeError, 400);

  if (!artistIds.length) {
    return apiJsonOk({ isrcs: [] as string[], hasMore: false, nextOffset: null as number | null });
  }

  return withNetworkAnalytics(supabaseService(), auth.user.id, body, async (db, args) => {
    const rows = await fetchPagesUpTo<{ isrc: string }>(PAGE_LIMIT + 1, (from, to) =>
      db.rpc("network_selection_scoped_isrcs", {
        ...args, p_artist_ids: artistIds, p_limit: to - from + 1, p_offset: offset + from,
      }),
    );
    const flat = rows.map(({ isrc }) => isrc);
    const hasMore = flat.length > PAGE_LIMIT;
    return apiJsonOk({
      isrcs: hasMore ? flat.slice(0, PAGE_LIMIT) : flat,
      hasMore,
      nextOffset: hasMore ? offset + PAGE_LIMIT : null,
    });
  });
}
