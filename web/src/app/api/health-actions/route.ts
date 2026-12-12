import { NextRequest } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";

import { supabaseServer } from "@/lib/supabase/server";
import { supabaseService } from "@/lib/supabase/service";
import { apiJsonErr, apiJsonOk, readJsonBodyOptional, requireAdmin } from "@/lib/api/server";
import { recomputeTotalsFrom, saveStreamOverrides } from "@/lib/overrides/saveStreamOverrides";
import { healthRepairCacheTags, isTodayUtc, filterActionableIsrcs } from "@/lib/health/repairRules";
import { recomputeActiveWarningSnapshot } from "@/lib/health/activeWarnings";
import { logWarn } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Runs after a repair has been saved, so a failure here must not be reported as a failed save.
 * The tags expire at once: the page reloads straight after the save and must not show old warnings.
 */
async function refreshAfterRepair(date: string) {
  try {
    await recomputeActiveWarningSnapshot(date);
  } catch (error) {
    logWarn("health-actions: warning refresh failed after a saved repair", {
      date,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  for (const tag of [...healthRepairCacheTags(date), "supabase"]) revalidateTag(tag, { expire: 0 });
  for (const path of ["/health", "/settings", "/", "/playlists", "/collectors", "/catalog"]) revalidatePath(path);
}

export async function POST(request: NextRequest) {
  try {
    return await handlePost(request);
  } catch (error) {
    return apiJsonErr(error instanceof Error ? error.message : "The repair could not be completed", 500);
  }
}

async function handlePost(request: NextRequest) {
  const sb = await supabaseServer();
  const auth = await requireAdmin(sb);
  if (!auth.ok) return auth.response;
  const user = auth.user;

  const body = await readJsonBodyOptional(request);
  const action = String(body.action ?? "");

  if (action === "retry_recompute") {
    const date = String(body.date ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return apiJsonErr("Invalid date (YYYY-MM-DD)", 400);
    const recomputeError = await recomputeTotalsFrom(supabaseService(), date);
    if (!recomputeError) await refreshAfterRepair(date);
    return apiJsonOk({ ok: true as const, action, date, recomputeError });
  }

  if (action === "exclude_stale") {
    const isrc = String(body.isrc ?? "").trim().toUpperCase();
    if (!isrc || !/^[A-Z]{2}[A-Z0-9]{10}$/.test(isrc)) {
      return apiJsonErr("Invalid ISRC", 400);
    }

    const svc = supabaseService();
    const { error } = await svc.from("health_warning_exclusions").upsert(
      [
        {
          code: "individual_tracks_stale",
          isrc,
          note: `Excluded from health page (${new Date().toISOString().slice(0, 10)})`,
        },
      ],
      { onConflict: "code,isrc" },
    );

    if (error) {
      const { error: insertErr } = await svc.from("health_warning_exclusions").insert([
        {
          code: "individual_tracks_stale",
          isrc,
          note: `Excluded from health page (${new Date().toISOString().slice(0, 10)})`,
        },
      ]);
      if (insertErr) {
        return apiJsonErr(insertErr.message, 500);
      }
    }

    return apiJsonOk({ ok: true as const, action: "exclude_stale" as const, isrc });
  }

  if (action === "quick_override") {
    const isrc = String(body.isrc ?? "").trim().toUpperCase();
    const date = String(body.date ?? "").trim();
    const streamsCumulative = Number(body.streams_cumulative);
    const note = String(body.note ?? "").trim();

    if (!isrc || !/^[A-Z]{2}[A-Z0-9]{10}$/.test(isrc)) {
      return apiJsonErr("Invalid ISRC", 400);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return apiJsonErr("Invalid date (YYYY-MM-DD)", 400);
    }
    if (!Number.isFinite(streamsCumulative) || !Number.isInteger(streamsCumulative) || streamsCumulative < 0) {
      return apiJsonErr("streams_cumulative must be a non-negative integer", 400);
    }
    if (!note) {
      return apiJsonErr("Note is required for overrides", 400);
    }

    const svc = supabaseService();

    const { data: track, error: trackError } = await svc.from("tracks").select("isrc").eq("isrc", isrc).maybeSingle();
    if (trackError) return apiJsonErr("Could not verify the track", 503);
    if (!track) {
      return apiJsonErr(`Track ${isrc} not found`, 404);
    }

    const saved = await saveStreamOverrides(svc, date, [
      {
        date,
        isrc,
        streams_cumulative_override: streamsCumulative,
        note,
        created_by: user.id,
      },
    ], { recompute: true, keepExisting: true });
    await refreshAfterRepair(date);

    return apiJsonOk({
      ok: true as const,
      action: "quick_override" as const,
      isrc,
      date,
      streams_cumulative: streamsCumulative,
      kept: saved.keptIsrcs.includes(isrc),
      recomputeError: saved.recomputeError,
    });
  }

  if (action === "batch_override") {
    const date = String(body.date ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return apiJsonErr("Invalid date (YYYY-MM-DD)", 400);
    }
    if (!isTodayUtc(date)) return apiJsonErr("Provider counts can only be applied to today's UTC snapshot", 400);

    const rawOverrides = body.overrides;
    if (!Array.isArray(rawOverrides) || rawOverrides.length === 0) {
      return apiJsonErr("overrides must be a non-empty array", 400);
    }

    const rawNotePrefix = String(body.notePrefix ?? "stale-fix").trim();
    const notePrefix = [
      "stale-fix",
      "missing-snapshot-fix",
      "prev-nonzero-fix",
    ].includes(rawNotePrefix)
      ? rawNotePrefix
      : "stale-fix";

    const validated: {
      isrc: string;
      streams_cumulative: number;
      providerLabel: string | null;
    }[] = [];
    for (const entry of rawOverrides) {
      const e = entry as Record<string, unknown>;
      const isrc = String(e.isrc ?? "").trim().toUpperCase();
      const sc = Number(e.streams_cumulative);
      if (!isrc || !/^[A-Z]{2}[A-Z0-9]{10}$/.test(isrc)) {
        return apiJsonErr(`Invalid ISRC: ${isrc}`, 400);
      }
      if (!Number.isFinite(sc) || !Number.isInteger(sc) || sc < 0) {
        return apiJsonErr(`Invalid streams_cumulative for ${isrc}`, 400);
      }
      const providerLabel = String(e.providerLabel ?? "").trim();
      validated.push({
        isrc,
        streams_cumulative: sc,
        providerLabel: providerLabel || null,
      });
    }

    const svc = supabaseService();

    const context = body.context === "missing_snapshot" || body.context === "prev_nonzero" ? body.context : "stale";
    const warningCode = context === "missing_snapshot" ? "catalog_missing_stream_snapshots"
      : context === "prev_nonzero" ? "catalog_streams_missing_prev_nonzero" : "individual_tracks_stale";
    const { data: warningRows, error: warningError } = await svc.from("ingestion_warnings")
      .select("details_json").eq("run_date", date).eq("code", warningCode);
    if (warningError) return apiJsonErr("Could not verify the current warning tracks", 503);
    const warningIsrcs = new Set<string>();
    for (const row of (warningRows ?? []) as Array<{ details_json?: Record<string, unknown> | null }>) {
      const details = row.details_json ?? {};
      const candidates = context === "missing_snapshot" ? details.missing_isrcs_sample
        : context === "prev_nonzero" ? details.affected_isrcs_with_prev_sample : details.affected_tracks;
      if (Array.isArray(candidates)) for (const item of candidates) {
        const rawIsrc = typeof item === "string" ? item : (item as { isrc?: unknown })?.isrc;
        if (typeof rawIsrc === "string") warningIsrcs.add(rawIsrc.trim().toUpperCase());
      }
    }
    const requestedIsrcs = validated.map((item) => item.isrc);
    if (filterActionableIsrcs([...warningIsrcs].map((isrc) => ({ isrc })), requestedIsrcs).length !== requestedIsrcs.length) {
      return apiJsonErr("One or more tracks are no longer in this warning", 409);
    }

    const rows = validated.map((v) => ({
      date,
      isrc: v.isrc,
      streams_cumulative_override: v.streams_cumulative,
      note: v.providerLabel
        ? `${notePrefix}: ${v.providerLabel} manual`
        : `${notePrefix}: stream lookup manual`,
      created_by: user.id,
    }));

    const saved = await saveStreamOverrides(svc, date, rows, { recompute: true, keepExisting: true });
    await refreshAfterRepair(date);

    return apiJsonOk({
      ok: true as const,
      action: "batch_override" as const,
      date,
      count: validated.length,
      isrcs: validated.map((v) => v.isrc),
      keptIsrcs: saved.keptIsrcs,
      recomputeError: saved.recomputeError,
    });
  }

  return apiJsonErr(`Unknown action: ${action}`, 400);
}
