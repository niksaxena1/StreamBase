"use server";

import { updateTag } from "next/cache";

import { requireUser } from "@/lib/api/server";
import { supabaseServer } from "@/lib/supabase/server";
import { recomputeActiveWarningSnapshot } from "@/lib/health/activeWarnings";
import { healthRepairCacheTags } from "@/lib/health/repairRules";

/**
 * Recompute the stored health warning snapshot and bust the cached health
 * warning data so the next render fetches fresh results.
 * Call this from client components (e.g. RefreshButton) before `router.refresh()`.
 */
export async function refreshHealthData(runDate?: string) {
  const sb = await supabaseServer();
  const auth = await requireUser(sb);
  if (!auth.ok) return;
  await recomputeActiveWarningSnapshot(runDate);
  if (runDate) {
    for (const tag of healthRepairCacheTags(runDate)) updateTag(tag);
  } else {
    updateTag("health");
  }
}
