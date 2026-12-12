import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { apiJsonErr, apiJsonOk } from "@/lib/api/server";
import { loadCompetitorLabelsWithImages } from "@/lib/competitorContext.server";
import { logError } from "@/lib/logger";
import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { requireData } from "@/lib/supabase/requireData";
import { canCompareCompetitorReleaseWeeks, type CompetitorReleaseSummaryRow } from "./shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Competitor side of Home "Change by release week": per competitor + release date totals for the
 * same 7-day windows as the own-catalog section. Read-only, competitor schema only, admin/competitor
 * access only. Only compares dates for which the own-catalog run has finished.
 */
export async function GET(request: NextRequest) {
  try {
    const { svc, user, isAdmin, appAccess } = await getRequestAppContext();
    if (!user) return apiJsonErr("unauthenticated", 401);
    if (!canCompareCompetitorReleaseWeeks(isAdmin, appAccess)) return apiJsonErr("forbidden", 403);
    const runDate = request.nextUrl.searchParams.get("run_date");
    if (!runDate || !/^\d{4}-\d{2}-\d{2}$/.test(runDate)) return apiJsonErr("invalid_run_date", 400);

    const ownRun = requireData(await svc.from("ingestion_runs").select("finished_at")
      .eq("run_date", runDate).eq("status", "success").maybeSingle(), "own catalog run");
    if (!ownRun?.finished_at) return apiJsonOk({ runDate, rows: null, labels: [] });

    // Rows precomputed hourly in competitor.release_week_summary_cache; computed live when that date is not cached.
    const comp = (svc as SupabaseClient).schema("competitor");
    const rows = requireData(await comp.rpc("release_week_summary_json", { p_run_date: runDate }), "competitor release weeks") as CompetitorReleaseSummaryRow[] | null;
    if (rows === null) return apiJsonOk({ runDate, rows: null, labels: [] });
    const labels = await loadCompetitorLabelsWithImages({ strict: true });
    return apiJsonOk({ runDate, labels, rows });
  } catch (error) {
    logError("[home-release-weeks-competitors] error", error);
    return apiJsonErr("Failed to load competitor release weeks", 500);
  }
}
