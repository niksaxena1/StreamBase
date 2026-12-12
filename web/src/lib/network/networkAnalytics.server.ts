import type { SupabaseClient } from "@supabase/supabase-js";
import { apiJsonErr } from "@/lib/api/server";
import { isAllCompetitorsKey } from "@/lib/competitorContext";
import { getAdminUserDatasetContext, type AdminDatasetContext } from "@/lib/datasetContext.server";
import { requireData } from "@/lib/supabase/requireData";
import { ALL_CATALOG_PLAYLIST_KEY, networkScopeRpcArgs } from "@/app/(main-flat)/network/networkScope";

export function networkArtistIds(input: unknown): string[] {
  return Array.isArray(input)
    ? [...new Set(input.flatMap((id) => typeof id === "string" && id.trim() ? [id.trim()] : []))]
    : [];
}

export function networkSelectionSizeError(artistIds: string[]): string | null {
  return artistIds.length > 12000 ? "Select 12,000 artists or fewer." : null;
}

export function networkAnalyticsScope(body: Record<string, unknown>, context: AdminDatasetContext) {
  const { datasetMode, competitorLabelKey } = context;
  if (body.datasetMode !== datasetMode ||
      (datasetMode === "competitor" && body.competitorLabelKey !== competitorLabelKey)) {
    return null;
  }
  if (datasetMode === "competitor" && (!competitorLabelKey || isAllCompetitorsKey(competitorLabelKey))) {
    return null;
  }
  const scope = body.scope as Record<string, unknown> | null | undefined;
  if (scope?.mode !== "catalog" && scope?.mode !== "playlist" && scope?.mode !== "custom") return null;
  const playlistKey = scope.mode === "playlist" && typeof scope.playlistKey === "string"
    ? scope.playlistKey.trim() : null;
  const customKeys = scope.mode === "custom"
    ? networkArtistIds(scope.customPlaylistKeys).filter((key) => key !== ALL_CATALOG_PLAYLIST_KEY)
    : [];
  if (scope.mode === "playlist" && (!playlistKey || playlistKey === ALL_CATALOG_PLAYLIST_KEY)) return null;
  if (scope.mode === "custom" && !customKeys.length) return null;
  const mode = scope.customPlaylistMode;
  return {
    schema: datasetMode === "competitor" ? "competitor" : "public",
    rpcArgs: {
      ...(datasetMode === "competitor" ? { p_label_key: competitorLabelKey } : {}),
      ...networkScopeRpcArgs({
        mode: scope.mode, playlistKey, customPlaylistKeys: customKeys,
        customPlaylistMode: mode === "all" || mode === "none" ? mode : "any",
      }),
      p_hide_non_primary: body.hideNonPrimary === true,
    },
  } as const;
}

export async function withNetworkAnalytics(
  svc: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
  run: (db: ReturnType<SupabaseClient["schema"]>, args: NonNullable<ReturnType<typeof networkAnalyticsScope>>["rpcArgs"]) => Promise<Response>,
): Promise<Response> {
  try {
    const context = await getAdminUserDatasetContext(svc, userId, { requireReads: true });
    const scope = networkAnalyticsScope(body, context);
    if (!scope) return apiJsonErr("The Network scope changed. Reload the page.", 409);
    if (context.datasetMode === "competitor") {
      const label = requireData(await svc.schema("competitor").from("labels").select("label_key")
        .eq("label_key", context.competitorLabelKey!).eq("is_active", true).maybeSingle(), "competitor label");
      if (!label) return apiJsonErr("The Network scope changed. Reload the page.", 409);
    }
    return await run(svc.schema(scope.schema), scope.rpcArgs);
  } catch (error) {
    console.error("Network analytics:", error);
    return apiJsonErr("Could not load Network data.", 500);
  }
}
