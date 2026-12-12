import { networkArtistIds, networkSelectionSizeError, withNetworkAnalytics } from "@/lib/network/networkAnalytics.server";
import { requireData } from "@/lib/supabase/requireData";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseService } from "@/lib/supabase/service";
import { apiJsonErr, apiJsonOk, readJsonBody, requireAdmin } from "@/lib/api/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";


export async function POST(req: Request) {
  const sb = await supabaseServer();
  const auth = await requireAdmin(sb);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = (parsed.body ?? {}) as Record<string, unknown>;
  const artistIds = networkArtistIds(body.artistIds);
  const sizeError = networkSelectionSizeError(artistIds);
  if (sizeError) return apiJsonErr(sizeError, 400);

  if (!artistIds.length) {
    return apiJsonOk({
      trackCount: 0,
      totalStreams: 0,
      dailyStreams: 0,
    });
  }

  return withNetworkAnalytics(supabaseService(), auth.user.id, body, async (db, args) => {
    const data = requireData(await db.rpc("network_selection_scoped_track_totals", {
      ...args, p_artist_ids: artistIds,
    }), "selection stream totals");
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) throw new Error("Missing selection totals");

    return apiJsonOk({
      trackCount: Number(row.track_count),
      totalStreams: Number(row.total_streams),
      dailyStreams: Number(row.daily_streams),
    });
  });
}
