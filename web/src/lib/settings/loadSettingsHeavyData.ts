import { CACHE_TTL_1H } from "@/lib/constants";
import { cachedQuery } from "@/lib/supabase/cache";
import { supabaseService } from "@/lib/supabase/service";
import { fetchAllPages } from "@/lib/library/paging";
import { fetchAllSettingsStreamOverrides, type SettingsStreamOverrideRow } from "./streamOverridesPaging";

export type SettingsTrackRow = {
  isrc: string;
  name: string | null;
  spotify_album_image_url: string | null;
  spotify_artist_names: string[] | null;
};

export type OverrideSuggestion = {
  isrc: string;
  code: "catalog_streams_missing_prev_nonzero" | "catalog_missing_stream_snapshots";
  suggestedStreams: number | null;
  prevStreams: number | null;
};

export type SettingsHeavyData = {
  loadError: string | null;
  allTracks: SettingsTrackRow[];
  unenrichedTracks: SettingsTrackRow[];
  overrideSuggestions: OverrideSuggestion[];
  exclusions: Array<{
    id: number;
    playlist_key: string | null;
    isrc: string;
    note: string | null;
    created_at: string | null;
  }>;
  enrichmentExclusions: Array<{
    id: number;
    playlist_key: string | null;
    isrc: string;
    note: string | null;
    created_at: string | null;
  }>;
  staleExclusions: Array<{
    id: number;
    playlist_key: string | null;
    isrc: string;
    note: string | null;
    created_at: string | null;
  }>;
  streamOverrides: SettingsStreamOverrideRow[];
  streamOverridesError: string | null;
};

async function fetchAllTracks(svc: ReturnType<typeof supabaseService>) {
  return (await fetchAllPages((from, to) => svc
      .from("tracks")
      .select("isrc,name,spotify_album_image_url,spotify_artist_names")
      .order("last_seen", { ascending: false })
      .order("isrc", { ascending: true })
      .range(from, to), 1000, 1000)) as SettingsTrackRow[];
}

async function fetchUnenrichedTracks(svc: ReturnType<typeof supabaseService>) {
  return (await fetchAllPages((from, to) => svc
      .from("tracks")
      .select("isrc,name,spotify_album_image_url,spotify_artist_names")
      .is("spotify_artist_ids", null)
      .order("last_seen", { ascending: false })
      .order("isrc", { ascending: true })
      .range(from, to), 1000, 1000)) as SettingsTrackRow[];
}

async function fetchOverrideSuggestions(svc: ReturnType<typeof supabaseService>, latestRunDate: string | null) {
  if (!latestRunDate) return [] as OverrideSuggestion[];

  const { data: warnRows, error } = await svc
    .from("ingestion_warnings")
    .select("code,details_json")
    .eq("run_date", latestRunDate)
    .in("code", ["catalog_streams_missing_prev_nonzero", "catalog_missing_stream_snapshots"])
    .limit(50);

  if (error) throw new Error(error.message);

  const byIsrc = new Map<string, OverrideSuggestion>();
  for (const w of (warnRows ?? []) as Array<Record<string, unknown>>) {
    const code = String(w?.code ?? "") as OverrideSuggestion["code"];
    const d = (w?.details_json ?? {}) as Record<string, unknown>;

    if (code === "catalog_streams_missing_prev_nonzero") {
      const affectedRows = Array.isArray(d?.affected_isrcs_with_prev_sample)
        ? (d.affected_isrcs_with_prev_sample as Record<string, unknown>[])
        : [];
      for (const r of affectedRows) {
        const isrc = String(r?.isrc ?? "").trim().toUpperCase();
        const prev = Number(r?.prev_streams_cumulative ?? NaN);
        if (!/^[A-Z0-9]{12}$/.test(isrc)) continue;
        const prevStreams = Number.isFinite(prev) ? prev : null;
        byIsrc.set(isrc, { isrc, code, prevStreams, suggestedStreams: prevStreams });
      }
    }

    if (code === "catalog_missing_stream_snapshots") {
      const isrcs = Array.isArray(d?.missing_isrcs_sample) ? (d.missing_isrcs_sample as unknown[]) : [];
      for (const raw of isrcs) {
        const isrc = String(raw ?? "").trim().toUpperCase();
        if (!/^[A-Z0-9]{12}$/.test(isrc)) continue;
        if (byIsrc.has(isrc)) continue;
        byIsrc.set(isrc, { isrc, code, prevStreams: null, suggestedStreams: null });
      }
    }
  }

  return Array.from(byIsrc.values());
}

export async function loadSettingsHeavyData(latestRunDate: string | null): Promise<SettingsHeavyData> {
  const cached = await cachedQuery(
    async () => {
      const svc = supabaseService();
      const exclusionCode = "non_catalog_tracks_present";
      const enrichmentExclusionCode = "tracks_missing_enrichment";
      const staleExclusionCode = "individual_tracks_stale";

      const [allTracks, unenrichedTracks, overrideSuggestions] = await Promise.all([
        fetchAllTracks(svc),
        fetchUnenrichedTracks(svc),
        fetchOverrideSuggestions(svc, latestRunDate),
      ]);

      let exclusions: SettingsHeavyData["exclusions"] = [];
      let enrichmentExclusions: SettingsHeavyData["enrichmentExclusions"] = [];
      let staleExclusions: SettingsHeavyData["staleExclusions"] = [];

      {
        const { data: exRows, error: exErr } = await svc
          .from("health_warning_exclusions")
          .select("id,playlist_key,isrc,note,created_at")
          .eq("code", exclusionCode)
          .order("created_at", { ascending: false })
          .limit(500);
        if (exErr) throw new Error(exErr.message);
        exclusions = (exRows ?? []) as SettingsHeavyData["exclusions"];
      }

      {
        const { data: exRows, error: exErr } = await svc
          .from("health_warning_exclusions")
          .select("id,playlist_key,isrc,note,created_at")
          .eq("code", enrichmentExclusionCode)
          .order("created_at", { ascending: false })
          .limit(500);
        if (exErr) throw new Error(exErr.message);
        enrichmentExclusions = (exRows ?? []) as SettingsHeavyData["enrichmentExclusions"];
      }

      {
        const { data: exRows, error: exErr } = await svc
          .from("health_warning_exclusions")
          .select("id,playlist_key,isrc,note,created_at")
          .eq("code", staleExclusionCode)
          .order("created_at", { ascending: false })
          .limit(500);
        if (exErr) throw new Error(exErr.message);
        staleExclusions = (exRows ?? []) as SettingsHeavyData["staleExclusions"];
      }

      return {
        data: {
          loadError: null,
          allTracks,
          unenrichedTracks,
          overrideSuggestions,
          exclusions,
          enrichmentExclusions,
          staleExclusions,
          streamOverrides: [],
          streamOverridesError: null,
        },
        error: null,
      };
    },
    `settings-heavy-${latestRunDate ?? "none"}`,
    CACHE_TTL_1H,
  );

  const overrides = await cachedQuery(async () => {
    const svc = supabaseService();
    const rows = await fetchAllSettingsStreamOverrides((from, to) => svc
      .from("track_daily_stream_overrides")
      .select("id,date,isrc,streams_cumulative_override,note,created_by,created_at")
      .order("date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to));
    return { data: rows as SettingsHeavyData["streamOverrides"], error: null };
  }, `settings-heavy-overrides-${latestRunDate ?? "none"}`, CACHE_TTL_1H);

  return {
    loadError: cached.error?.message ?? null,
    ...(cached.data ?? {
      allTracks: [],
      unenrichedTracks: [],
      overrideSuggestions: [],
      exclusions: [],
      enrichmentExclusions: [],
      staleExclusions: [],
      streamOverrides: [],
      streamOverridesError: null,
    }),
    streamOverrides: (overrides.data ?? []) as SettingsHeavyData["streamOverrides"],
    streamOverridesError: overrides.error?.message ?? null,
  };
}
