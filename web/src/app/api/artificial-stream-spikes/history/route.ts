import { recentStreamFloor } from "@/lib/streamHistoryBounds";
import { NextRequest } from "next/server";

import { apiJsonErr, apiJsonOk } from "@/lib/api/server";
import { isPlaylistWatchOnlyAccess } from "@/lib/appAccess";
import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { resolveHomeDataset } from "@/lib/home/homeDataset.server";
import { supabaseService } from "@/lib/supabase/service";
import { getRollbackDate, rollbackDataDateToRunDate } from "@/lib/rollback";
import { ALL_COMPETITORS_KEY } from "@/lib/competitorContext";
import { filterCompetitorSpikeHistory } from "@/lib/home/competitorSpikeHistory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_POINTS = 400;

function normalizeIsrc(raw: string | null): string {
  return String(raw ?? "").trim().toUpperCase();
}

function addDaysIso(dateIso: string, deltaDays: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export async function GET(request: NextRequest) {
  const context = await getRequestAppContext();
  const { user, isAdmin, appAccess, svc } = context;
  if (!user) return apiJsonErr("unauthenticated", 401);
  if (isPlaylistWatchOnlyAccess(appAccess) || (!isAdmin && !appAccess.ownCatalog && !appAccess.competitor)) return apiJsonErr("forbidden", 403);

  const isrc = normalizeIsrc(request.nextUrl.searchParams.get("isrc"));
  if (!isrc) {
    return apiJsonErr("Missing isrc.", 400);
  }

  const settingsResult = await svc.from("user_settings").select("dataset_mode,competitor_label_key").eq("user_id", user.id).maybeSingle();
  if (settingsResult.error) return apiJsonErr(settingsResult.error.message, 500);
  const { datasetMode, competitorLabelKey } = await resolveHomeDataset({ svc, settings: settingsResult.data, labels: context.shellContext.competitorLabels });
  const rollbackDate = await getRollbackDate();
  const rollbackRunDate = rollbackDate ? rollbackDataDateToRunDate(rollbackDate) : null;
  const queryHistory = (source: ReturnType<typeof supabaseService>) => {
    let query = source
      .from("track_daily_streams_effective_public")
      .select("date,streams_cumulative")
      .eq("isrc", isrc)
      .gte("date", recentStreamFloor());
    if (rollbackRunDate) query = query.lte("date", rollbackRunDate);
    return query;
  };
  const result = datasetMode === "competitor"
    ? await queryHistory(svc.schema("competitor") as unknown as ReturnType<typeof supabaseService>).order("date", { ascending: true }).limit(MAX_POINTS)
    : await queryHistory(svc).order("date", { ascending: true }).limit(MAX_POINTS);
  const { data, error } = result;

  if (error) {
    return apiJsonErr(error.message, 500);
  }

  let rows = (data ?? []) as Array<{ date?: unknown; streams_cumulative?: unknown }>;
  if (datasetMode === "competitor" && competitorLabelKey && competitorLabelKey !== ALL_COMPETITORS_KEY) {
    const comp = svc.schema("competitor");
    const { data: playlists, error: playlistError } = await comp.from("playlists")
      .select("playlist_key").eq("label_key", competitorLabelKey);
    if (playlistError) return apiJsonErr(playlistError.message, 500);
    const playlistKeys = (playlists ?? []).map((playlist: { playlist_key: string }) => playlist.playlist_key).filter(Boolean);
    if (!playlistKeys.length) rows = [];
    else {
      const { data: memberships, error: membershipError } = await comp.from("playlist_memberships")
        .select("valid_from,valid_to").eq("isrc", isrc).in("playlist_key", playlistKeys);
      if (membershipError) return apiJsonErr(membershipError.message, 500);
      rows = filterCompetitorSpikeHistory(rows, memberships ?? []);
    }
  }
  let previousDate: string | null = null;
  let previousTotal: number | null = null;

  const points = rows.map((row) => {
    const date = String(row.date ?? "").slice(0, 10);
    const total =
      row.streams_cumulative != null && Number.isFinite(Number(row.streams_cumulative))
        ? Number(row.streams_cumulative)
        : null;

    let daily: number | null = null;
    if (
      previousDate &&
      total !== null &&
      previousTotal !== null &&
      date === addDaysIso(previousDate, 1)
    ) {
      daily = total - previousTotal;
    }

    previousDate = date || previousDate;
    previousTotal = total ?? previousTotal;

    return {
      date,
      total_streams_cumulative: total,
      daily_streams_delta: daily,
    };
  });

  return apiJsonOk({ points });
}
