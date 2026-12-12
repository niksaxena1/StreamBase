import { networkArtistIds, withNetworkAnalytics } from "@/lib/network/networkAnalytics.server";
import { requireData } from "@/lib/supabase/requireData";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseService } from "@/lib/supabase/service";
import { apiJsonOk, readJsonBody, requireAdmin } from "@/lib/api/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const CHUNK = 800;

type RpcRow = {
  artist_id: string;
  total_streams_in_scope: number;
  daily_streams_in_scope: number;
  tracks_all_catalog: number;
  total_streams_all_catalog: number;
  daily_streams_all_catalog: number;
};

export async function POST(req: Request) {
  const sb = await supabaseServer();
  const auth = await requireAdmin(sb);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = (parsed.body ?? {}) as Record<string, unknown>;
  const artistIds = networkArtistIds(body.artistIds);
  if (!artistIds.length) {
    return apiJsonOk({ rows: [] as RpcRow[] });
  }

  return withNetworkAnalytics(supabaseService(), auth.user.id, body, async (db, args) => {
    const merged: RpcRow[] = [];
    for (const part of chunk(artistIds, CHUNK)) {
      const data = requireData(await db.rpc("network_export_artist_stream_stats", {
        ...args, p_artist_ids: part,
      }), "artist stream statistics");

      const rows = (data ?? []) as Array<{
        artist_id: string;
        total_streams_in_scope: number | string | null;
        daily_streams_in_scope: number | string | null;
        tracks_all_catalog: number | string | null;
        total_streams_all_catalog: number | string | null;
        daily_streams_all_catalog: number | string | null;
      }>;

      for (const r of rows) {
        merged.push({
          artist_id: r.artist_id,
          total_streams_in_scope: Number(r.total_streams_in_scope ?? 0) || 0,
          daily_streams_in_scope: Number(r.daily_streams_in_scope ?? 0) || 0,
          tracks_all_catalog: Number(r.tracks_all_catalog ?? 0) || 0,
          total_streams_all_catalog: Number(r.total_streams_all_catalog ?? 0) || 0,
          daily_streams_all_catalog: Number(r.daily_streams_all_catalog ?? 0) || 0,
        });
      }
    }

    return apiJsonOk({ rows: merged });
  });
}
