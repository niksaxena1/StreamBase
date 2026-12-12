import { supabaseServer } from "@/lib/supabase/server";
import { supabaseService } from "@/lib/supabase/service";
import { requireAdmin, apiJsonErr, apiJsonOk } from "@/lib/api/server";
import { fetchAllPages } from "@/lib/library/paging";

export const dynamic = "force-dynamic";

export async function GET() {
  const sb = await supabaseServer();
  const auth = await requireAdmin(sb);
  if (!auth.ok) return auth.response;
  try {
    const svc = supabaseService();
    const allTracks = await fetchAllPages((from, to) => svc.from("tracks").select("isrc,name,spotify_album_image_url,spotify_artist_names,spotify_artist_ids").order("last_seen", { ascending: false }).order("isrc", { ascending: true }).range(from, to), 1000, 1000);
    return apiJsonOk({ allTracks });
  } catch (error) {
    return apiJsonErr(error instanceof Error ? error.message : "Could not load tracks.", 500);
  }
}
