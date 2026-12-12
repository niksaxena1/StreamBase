import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { isPlaylistWatchOnlyAccess } from "@/lib/appAccess";
import { apiJsonErr, apiJsonOk } from "@/lib/api/server";
import { logError } from "@/lib/logger";
import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { addDaysISO } from "@/lib/sotDates";
import { requireData } from "@/lib/supabase/requireData";
import type { ReleaseWeekTrack } from "@/app/(main-flat)/home/releaseWeeks";
import { canCompareCompetitorReleaseWeeks } from "./competitors/shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { svc, user, isAdmin, appAccess } = await getRequestAppContext();
    if (!user) return apiJsonErr("unauthenticated", 401);
    if (isPlaylistWatchOnlyAccess(appAccess) || (!isAdmin && !appAccess.ownCatalog)) return apiJsonErr("forbidden", 403);
    const date = request.nextUrl.searchParams.get("run_date");
    if (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return apiJsonErr("invalid_run_date", 400);
    const competitorsAvailable = canCompareCompetitorReleaseWeeks(isAdmin, appAccess);
    const completedRuns = svc.from("ingestion_runs").select("run_date,finished_at")
      .eq("status", "success").not("finished_at", "is", null);
    const selected = requireData(await (date
      ? completedRuns.eq("run_date", date)
      : completedRuns.gte("run_date", addDaysISO(new Date().toISOString().slice(0, 10), -14))
        .order("run_date", { ascending: false }).limit(1)).maybeSingle(), "own catalog release-week run");
    if (!selected) return apiJsonOk({ runDate: null, tracks: [], competitorsAvailable });

    const tracks: ReleaseWeekTrack[] = [];
    const size = 1000;
    const runDate = selected.run_date;
    // The generated database types predate this RPC.
    const client: SupabaseClient = svc;
    for (let offset = 0; ; offset += size) {
      const page = requireData(await client.rpc("home_release_week_rows", { p_run_date: runDate })
        .order("isrc").range(offset, offset + size - 1), "own catalog release weeks") as ReleaseWeekTrack[];
      tracks.push(...page);
      if (page.length < size) break;
    }
    const confirmed = requireData(await svc.from("ingestion_runs").select("finished_at")
      .eq("run_date", runDate).eq("status", "success").maybeSingle(), "own catalog release-week run");
    if (confirmed?.finished_at !== selected.finished_at) return apiJsonErr("Release-week data is being refreshed.", 409);
    return apiJsonOk({ runDate, tracks, competitorsAvailable });
  } catch (error) {
    logError("[home-release-weeks] error", error);
    return apiJsonErr("Failed to load release weeks", 500);
  }
}
