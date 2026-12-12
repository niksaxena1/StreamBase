import { perfServerStep } from "@/lib/perfTiming.server";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { TrackStreamsXYPoint } from "@/components/charts/TrackStreamsXYChart";
import { normalizeReleaseDateFromRpc } from "@/components/charts/trackReleaseCohorts";
import type {
  HomeDashboardSearchParams,
  EntityHistoryRow,
  HomeDashboardServerProps,
  ManualOverrideAnnotation,
  PlaylistDailyStatsRow,
} from "@/app/(main-flat)/home/homeTypes";
export { loadHomeDiagnosticsDataForUser } from "@/lib/home/loadHomeDiagnostics";
import { CACHE_TTL_1H, HOME_SCATTER_HARD_CAP } from "@/lib/constants";
import { getRollbackDate, rollbackDataDateToRunDate } from "@/lib/rollback";
import { SOT_DATA_LAG_DAYS, addDaysISO, dataDateFromRunDate } from "@/lib/sotDates";
import { cachedQuery } from "@/lib/supabase/cache";
import { loadHomeAnnotationMemberships } from "@/lib/home/homeAnnotationMemberships";
import { fetchPagesUpTo } from "@/lib/library/paging";
import { createPageScheduler, fetchOrderedPages, type PageScheduler } from "@/lib/supabase/orderedPages";
import { supabaseService } from "@/lib/supabase/service";
import { normalizeDatasetMode } from "@/lib/datasetMode";
import { aggregateCompetitorPlaylistHistory } from "@/lib/competitorAnalytics";
import { ALL_COMPETITORS_KEY, resolveCompetitorLabelKey } from "@/lib/competitorContext";
import { loadHomeDiagnostics } from "@/lib/home/loadHomeDiagnostics";
import { resolveHomeDataset } from "@/lib/home/homeDataset.server";
import { readHomeDiagnosticSnapshot, snapshotOrLive } from "@/lib/home/homeDiagnosticSnapshots";
import { homeHistoryEndRunDate } from "@/lib/home/homeRangeModel";
import { resolveScatterSelection } from "@/lib/home/scatterSelection";
import { scatterLabelMetadata } from "@/lib/home/scatterLabels";
import type { RequestAppContext } from "@/lib/requestAppContext.server";

type Svc = ReturnType<typeof supabaseService>;

type TrackMetaRow = {
  isrc: string;
  name: string | null;
  release_date: string | null;
  spotify_album_image_url: string | null;
  spotify_artist_names: string[] | null;
  spotify_artist_ids: string[] | null;
};

type TrackOverrideRow = {
  date: string;
  isrc: string;
  note: string | null;
};

type PlaylistMembershipRow = {
  playlist_key: string;
  isrc: string;
  valid_from: string;
  valid_to: string | null;
};

function addDaysIso(dateIso: string, deltaDays: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function isIsoDateInRange(args: { d: string; start: string; end: string }) {
  return args.d >= args.start && args.d <= args.end;
}

function isMembershipActiveAtDate(m: PlaylistMembershipRow, runDate: string) {
  if (!m.valid_from) return false;
  if (m.valid_from > runDate) return false;
  if (m.valid_to && m.valid_to < runDate) return false;
  return true;
}

function isIsoDateString(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function sanitizeIsoDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  if (!isIsoDateString(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return s;
}

async function fetchTrackScatterPoints(svc: Svc, args: { runDate: string; prevDate: string }) {
  const rows = await fetchOrderedPages<Record<string, unknown>>({
    pageSize: 1000,
    maxRows: HOME_SCATTER_HARD_CAP,
    fetchPage: async (offset, withCount) => {
      const { data, error, count } = await svc
      .rpc("home_track_scatter_points", {
        p_run_date: args.runDate,
        p_prev_date: args.prevDate,
      }, withCount ? { count: "exact" } : undefined)
      .range(offset, offset + 999);
      if (error) throw error;
      return { data, count };
    },
  });
  return uniqueScatterRows(rows);
}

async function fetchCompetitorTrackScatterPoints(
  svc: Svc,
  args: { labelKey: string; runDate: string; prevDate: string; schedule: PageScheduler; overrideVersion: string | null },
) {
  const result = await snapshotOrLive<Record<string, unknown>[]>({
    eligible: args.prevDate === addDaysISO(args.runDate, -1),
    overrideVersion: args.overrideVersion,
    read: () => args.schedule(() => readHomeDiagnosticSnapshot({ svc, dataset: "competitor",
      runDate: args.runDate, labelKey: args.labelKey, kind: "track_scatter_points_for_label" })),
    live: async () => ({
      data: await fetchOrderedPages<Record<string, unknown>>({
        pageSize: 1000,
        maxRows: HOME_SCATTER_HARD_CAP,
        fetchPage: (offset, withCount) => args.schedule(async () => {
          const { data, error, count } = await svc
            .schema("competitor")
            .rpc("home_track_scatter_points_for_label", {
              label_key: args.labelKey,
              run_date: args.runDate,
              prev_date: args.prevDate,
            }, withCount ? { count: "exact" } : undefined)
            .range(offset, offset + 999);
          if (error) throw error;
          return { data, count };
        }),
      }),
      error: null,
    }),
  });
  return uniqueScatterRows((result.data ?? []).slice(0, HOME_SCATTER_HARD_CAP));
}

function uniqueScatterRows(rows: Record<string, unknown>[]) {
  const seenIsrc = new Set<string>();
  return rows.filter((row) => {
    const isrc = String(row?.isrc ?? "").trim();
    if (!isrc || seenIsrc.has(isrc)) return false;
    seenIsrc.add(isrc);
    return true;
  });
}

function shortHash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
}

type DistroPlaylistInfo = { name: string; imageUrl: string | null };

type MembershipRow = { isrc: string; playlist_key: string; valid_to: string | null };

async function fetchAllPlaylistMembershipRowsForIsrcChunk(
  svc: Svc,
  runDate: string,
  isrcChunk: string[],
): Promise<{ data: MembershipRow[]; error: { message: string; code?: string } | null }> {
  const pageSize = 1000;
  const allRows: MembershipRow[] = [];
  let from = 0;
  while (true) {
    const res = await svc
      .from("playlist_memberships")
      .select("isrc,playlist_key,valid_to")
      .in("isrc", isrcChunk)
      .lte("valid_from", runDate)
      .range(from, from + pageSize - 1);
    if (res.error) return { data: [], error: res.error };
    const rows = (res.data ?? []) as MembershipRow[];
    allRows.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return { data: allRows, error: null };
}

async function fetchDistroPlaylistsByKeys(
  svc: Svc,
  playlistKeys: string[],
): Promise<{
  data: Array<{
    playlist_key: string;
    display_name: string | null;
    spotify_playlist_image_url: string | null;
  }>;
  error: { message: string; code?: string } | null;
}> {
  const keyBatchSize = 1000;
  const pageSize = 1000;
  const out: Array<{
    playlist_key: string;
    display_name: string | null;
    spotify_playlist_image_url: string | null;
  }> = [];
  for (let k = 0; k < playlistKeys.length; k += keyBatchSize) {
    const keyBatch = playlistKeys.slice(k, k + keyBatchSize);
    let from = 0;
    while (true) {
      const res = await svc
        .from("playlists")
        .select("playlist_key,display_name,spotify_playlist_image_url")
        .in("playlist_key", keyBatch)
        .eq("playlist_type", "Distro")
        .range(from, from + pageSize - 1);
      if (res.error) return { data: [], error: res.error };
      const rows = (res.data ?? []) as typeof out;
      out.push(...rows);
      if (rows.length < pageSize) break;
      from += pageSize;
    }
  }
  return { data: out, error: null };
}

async function fetchDistroByIsrcForHome(svc: Svc, runDate: string, isrcs: string[]): Promise<Map<string, DistroPlaylistInfo>> {
  const distroByIsrc = new Map<string, DistroPlaylistInfo>();
  const unique = [...new Set(isrcs.filter(Boolean))];
  if (!unique.length || !runDate) return distroByIsrc;

  const chunkSize = 500;
  const chunks: Array<{ chunk: string[]; chunkKey: string }> = [];
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    chunks.push({ chunk, chunkKey: `${i}-${shortHash([...chunk].sort().join(","))}` });
  }

  // Each chunk's membership → playlist lookup is independent; run chunks in
  // parallel (previously ~2 serialized round trips per chunk).
  const chunkResults = await Promise.all(
    chunks.map(async ({ chunk, chunkKey }) => {
      const { data: memRows, error: memErr } = await cachedQuery(
        async () => fetchAllPlaylistMembershipRowsForIsrcChunk(svc, runDate, chunk),
        `home-scatter-distro-mem-${runDate}-${chunkKey}`,
        CACHE_TTL_1H,
      );
      if (memErr) throw memErr;

      const activeMemRows = ((memRows ?? []) as MembershipRow[]).filter(
        (r) => r.valid_to == null || r.valid_to >= runDate,
      );
      const uniquePlaylistKeys = [...new Set(activeMemRows.map((r) => r.playlist_key))];
      if (!uniquePlaylistKeys.length) return null;

      const plKey = `${chunkKey}-${shortHash(uniquePlaylistKeys.slice().sort().join("|"))}`;

      const { data: plRows, error: plErr } = await cachedQuery(
        async () => fetchDistroPlaylistsByKeys(svc, uniquePlaylistKeys),
        `home-scatter-distro-pl-${runDate}-${plKey}`,
        CACHE_TTL_1H,
      );
      if (plErr) throw plErr;

      return { activeMemRows, plRows };
    }),
  );

  // Merge in chunk order to preserve first-wins semantics.
  for (const result of chunkResults) {
    if (!result) continue;
    const distroPlaylistMap = new Map(
      ((result.plRows ?? []) as Array<{ playlist_key: string; display_name: string | null; spotify_playlist_image_url: string | null }>).map(
        (p) => [
          p.playlist_key,
          { name: p.display_name ?? p.playlist_key, imageUrl: p.spotify_playlist_image_url ?? null },
        ],
      ),
    );
    for (const r of result.activeMemRows) {
      const info = distroPlaylistMap.get(r.playlist_key);
      if (info && !distroByIsrc.has(r.isrc)) distroByIsrc.set(r.isrc, info);
    }
  }

  return distroByIsrc;
}

type MemberPlaylistInfo = { key: string; name: string; imageUrl: string | null };

async function fetchCompetitorPlaylistsByIsrcForHome(
  svc: Svc,
  runDate: string,
  isrcs: string[],
  competitorLabelKey: string | null,
): Promise<Map<string, MemberPlaylistInfo[]>> {
  const byIsrc = new Map<string, MemberPlaylistInfo[]>();
  const unique = [...new Set(isrcs.filter(Boolean))];
  if (!unique.length || !runDate) return byIsrc;

  const chunkSize = 500;
  const chunks: Array<{ chunk: string[]; chunkKey: string }> = [];
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    chunks.push({ chunk, chunkKey: `${i}-${shortHash([...chunk].sort().join(","))}-${competitorLabelKey ?? "all"}` });
  }

  // Chunks are independent; run them in parallel (previously serialized).
  const chunkResults = await Promise.all(
    chunks.map(async ({ chunk, chunkKey }) => {
      const { data: memRows, error: memErr } = await cachedQuery(
        async () => {
          const q = svc
            .schema("competitor")
            .from("playlist_memberships")
            .select("isrc,playlist_key")
            .in("isrc", chunk)
            .lte("valid_from", runDate)
            .or(`valid_to.is.null,valid_to.gte.${runDate}`);
          return await q;
        },
        `home-scatter-comp-pl-mem-${runDate}-${chunkKey}`,
        CACHE_TTL_1H,
      );
      if (memErr) throw memErr;

      const memberships = (memRows ?? []) as Array<{ isrc: string; playlist_key: string }>;
      const playlistKeys = [...new Set(memberships.map((r) => r.playlist_key).filter(Boolean))];
      if (!playlistKeys.length) return null;

      const { data: plRows, error: plErr } = await cachedQuery(
        async () => {
          let q = svc
            .schema("competitor")
            .from("playlists")
            .select("playlist_key,display_name,spotify_playlist_image_url,display_order")
            .in("playlist_key", playlistKeys)
            .eq("is_active", true);
          if (competitorLabelKey) q = q.eq("label_key", competitorLabelKey);
          return await q.order("display_order", { ascending: true, nullsFirst: false }).order("display_name", {
            ascending: true,
          });
        },
        `home-scatter-comp-pl-meta-${runDate}-${chunkKey}`,
        CACHE_TTL_1H,
      );
      if (plErr) throw plErr;

      return { memberships, plRows };
    }),
  );

  for (const result of chunkResults) {
    if (!result) continue;
    const { memberships, plRows } = result;
    const playlistMeta = new Map(
      ((plRows ?? []) as Array<{
        playlist_key: string;
        display_name: string | null;
        spotify_playlist_image_url: string | null;
      }>).map((p) => [
        p.playlist_key,
        {
          key: p.playlist_key,
          name: (p.display_name ?? p.playlist_key).trim(),
          imageUrl: p.spotify_playlist_image_url ?? null,
        },
      ]),
    );

    for (const m of memberships) {
      const pl = playlistMeta.get(m.playlist_key);
      if (!pl) continue;
      const list = byIsrc.get(m.isrc) ?? [];
      if (!list.some((x) => x.key === pl.key)) list.push(pl);
      byIsrc.set(m.isrc, list);
    }
  }

  return byIsrc;
}

async function fetchTrackMetaByIsrc(svc: Svc, isrcs: string[]) {
  if (!isrcs.length) return new Map<string, TrackMetaRow>();

  const batchSize = 250;
  const out = new Map<string, TrackMetaRow>();
  const sorted = [...isrcs].sort();
  const batches: string[][] = [];
  for (let i = 0; i < sorted.length; i += batchSize) batches.push(sorted.slice(i, i + batchSize));

  const batchResults = await Promise.all(
    batches.map((batch, idx) =>
      cachedQuery(
        async () =>
          await svc
            .from("tracks")
            .select("isrc,name,release_date,spotify_album_image_url,spotify_artist_names,spotify_artist_ids")
            .in("isrc", batch),
        `home-track-meta-for-overrides-b${idx}-${batch.join(",")}`,
        CACHE_TTL_1H,
      ),
    ),
  );

  for (const { data, error } of batchResults) {
    if (error) throw error;
    for (const r of (data ?? []) as TrackMetaRow[]) out.set(r.isrc, r);
  }
  return out;
}

export async function resolveHomeScatterSelection(args: {
  svc: Svc;
  sp: HomeDashboardSearchParams;
  datasetMode: "own" | "competitor";
  competitorLabelKey: string | null;
  latestRunDate: string | null;
  latestDataDate: string | null;
  /** Already started alongside the playlist date lookup by the API loader. */
  latestTrackRunDate?: string | null;
  rollbackRunDate?: string | null;
}) {
  const { svc, sp, datasetMode, competitorLabelKey, latestRunDate, latestDataDate } = args;
  const requestedDataDate = sanitizeIsoDate(sp.xy_date);
  let latestTrackRunDate: string | null = args.latestTrackRunDate ?? null;

  if (datasetMode === "competitor" && competitorLabelKey && !requestedDataDate && args.latestTrackRunDate === undefined) {
    try {
      latestTrackRunDate = await fetchLatestCompetitorTrackRunDate(svc, args.rollbackRunDate);
    } catch {
      // Keep the history-derived date as a safe fallback.
    }
  }
  return resolveScatterSelection({
    datasetMode,
    requestedDataDate,
    latestDataDate,
    latestRunDate,
    latestTrackRunDate,
    rollbackRunDate: args.rollbackRunDate ?? null,
  });
}

/** Newest run date with Home stats for this scope, ignoring any custom range but respecting the rollback date. */
async function fetchNewestHomeStatsRunDate(args: {
  svc: Svc;
  datasetMode: "own" | "competitor";
  playlistKey: string;
  competitorLabelKey: string | null;
  rollbackRunDate: string | null;
}): Promise<string | null> {
  const { svc, datasetMode, playlistKey, competitorLabelKey, rollbackRunDate } = args;
  if (datasetMode === "competitor") {
    const comp = svc.schema("competitor");
    let playlistsQuery = comp.from("playlists").select("playlist_key").eq("is_active", true);
    if (competitorLabelKey && competitorLabelKey !== ALL_COMPETITORS_KEY) playlistsQuery = playlistsQuery.eq("label_key", competitorLabelKey);
    const { data: playlists } = await playlistsQuery;
    const keys = ((playlists ?? []) as Array<{ playlist_key: string }>).map((p) => p.playlist_key).filter(Boolean);
    if (!keys.length) return null;
    let q = comp.from("playlist_daily_stats").select("date").in("playlist_key", keys);
    if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
    const { data } = await q.order("date", { ascending: false }).limit(1).maybeSingle();
    return (data as { date?: string } | null)?.date ?? null;
  }
  let q = svc.from("playlist_daily_stats").select("date").eq("playlist_key", playlistKey);
  if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
  const { data } = await q.order("date", { ascending: false }).limit(1).maybeSingle();
  return (data as { date?: string } | null)?.date ?? null;
}

async function fetchLatestCompetitorTrackRunDate(svc: Svc, throughRunDate?: string | null): Promise<string | null> {
  try {
    let q = svc.schema("competitor").from("track_daily_streams").select("date");
    if (throughRunDate) q = q.lte("date", throughRunDate);
    const { data } = await q.order("date", { ascending: false }).limit(1).maybeSingle();
    return (data as { date?: string } | null)?.date ?? null;
  } catch {
    return null;
  }
}

export async function loadHomeScatterPoints(args: {
  svc: Svc;
  datasetMode: "own" | "competitor";
  competitorLabelKey: string | null;
  competitorLabelName: string | null;
  selectedRunDate: string | null;
}): Promise<{ points: TrackStreamsXYPoint[]; errorMessage: string | null }> {
  const { svc, datasetMode, competitorLabelKey, competitorLabelName, selectedRunDate } = args;
  // Keep unresolved competitor selections empty, including when a stale cache
  // entry or a caller-supplied date would otherwise reach the own-catalog RPC.
  if (datasetMode === "competitor" && !competitorLabelKey) {
    return { points: [], errorMessage: null };
  }
  const scatterCacheKey = `home-track-scatter-v11-${datasetMode}-${competitorLabelKey ?? "none"}-${selectedRunDate ?? "none"}`;
  const { data: trackScatterPoints, error: trackScatterErr } = await cachedQuery(
    async () => {
      if (!selectedRunDate) return { data: [] as TrackStreamsXYPoint[], error: null };

      const prevRunDate = addDaysIso(selectedRunDate, -1);
      const schedule = createPageScheduler(4);
      let overrideVersion: string | null = null;
      if (datasetMode === "competitor") {
        try {
          const version = await svc.schema("competitor").rpc("spotibase_override_version");
          if (!version.error && typeof version.data === "string") overrideVersion = version.data;
        } catch { /* A failed version read forces live scatter. */ }
      }

      const rows =
        datasetMode === "competitor" && competitorLabelKey
          ? competitorLabelKey === ALL_COMPETITORS_KEY
            ? (
                await Promise.all(
                  (
                    (
                      await svc
                        .schema("competitor")
                        .from("labels")
                        .select("label_key,display_name")
                        .eq("is_active", true)
                    ).data ?? []
                  ).map(async (label: { label_key: string; display_name: string }) =>
                    (await fetchCompetitorTrackScatterPoints(svc, {
                      labelKey: label.label_key,
                      runDate: selectedRunDate,
                      prevDate: prevRunDate,
                      schedule,
                      overrideVersion,
                    })).map((row) => ({
                      ...row,
                      competitor_label_key: label.label_key,
                      competitor_label_name: label.display_name,
                    })),
                  ),
                )
              ).flat()
            : (await fetchCompetitorTrackScatterPoints(svc, {
                labelKey: competitorLabelKey,
                runDate: selectedRunDate,
                prevDate: prevRunDate,
                schedule,
                overrideVersion,
              })).map((row) => ({
                ...row,
                competitor_label_key: competitorLabelKey,
                competitor_label_name: competitorLabelName ?? competitorLabelKey,
              }))
          : await fetchTrackScatterPoints(svc, {
              runDate: selectedRunDate,
              prevDate: prevRunDate,
            });

      const points = rows
        .map((r: Record<string, unknown>) => {
          const total = Number(r.total_streams_cumulative ?? 0);
          if (!isFinite(total)) return null;
          const isrc = String(r?.isrc ?? "").trim();
          const name = typeof r?.name === "string" ? r.name : null;
          const release_date = normalizeReleaseDateFromRpc(r?.release_date) ?? null;
          const artist_names = Array.isArray(r?.artist_names) ? (r.artist_names as string[]) : null;
          const artist_ids = Array.isArray(r?.artist_ids) ? (r.artist_ids as string[]) : null;
          const album_image_url = typeof r?.album_image_url === "string" ? r.album_image_url : null;
          const spotify_track_id = typeof r?.spotify_track_id === "string" ? r.spotify_track_id : null;
          return {
            isrc,
            name,
            release_date: release_date ?? undefined,
            artist_names,
            artist_ids,
            album_image_url,
            total_streams_cumulative: total,
            daily_streams_delta: r.daily_streams_delta == null ? null : Number(r.daily_streams_delta),
            has_prev_day: Boolean(r.has_prev_day),
            spotify_track_id: spotify_track_id ?? undefined,
            ...scatterLabelMetadata(datasetMode, r),
          } as TrackStreamsXYPoint;
        })
        .filter((p): p is TrackStreamsXYPoint => p !== null);

      if (datasetMode === "competitor") {
        const labelKeyForMemberships =
          competitorLabelKey && competitorLabelKey !== ALL_COMPETITORS_KEY ? competitorLabelKey : null;
        const playlistsByIsrc = await fetchCompetitorPlaylistsByIsrcForHome(
          svc,
          selectedRunDate,
          points.map((p) => p.isrc),
          labelKeyForMemberships,
        );
        const withPlaylists: TrackStreamsXYPoint[] = points.map((p) => ({
          ...p,
          memberPlaylists: playlistsByIsrc.get(p.isrc) ?? [],
        }));
        return { data: withPlaylists, error: null };
      }

      const distroByIsrc = await fetchDistroByIsrcForHome(svc, selectedRunDate, points.map((p) => p.isrc));

      const withDistro: TrackStreamsXYPoint[] = points.map((p) => {
        const d = distroByIsrc.get(p.isrc);
        return {
          ...p,
          distroPlaylistName: d?.name ?? null,
          distroPlaylistImageUrl: d?.imageUrl ?? null,
        };
      });

      return { data: withDistro, error: null };
    },
    scatterCacheKey,
    CACHE_TTL_1H,
  );

  return {
    points: trackScatterPoints ?? [],
    errorMessage: trackScatterErr?.message ?? null,
  };
}

export async function loadHomeScatterDataForUser(args: {
  svc: Svc;
  userId: string;
  sp: HomeDashboardSearchParams;
  context?: Pick<RequestAppContext, "settings" | "shellContext">;
}): Promise<{ points: TrackStreamsXYPoint[]; errorMessage: string | null; dataDate: string | null }> {
  const { svc, userId, sp } = args;
  const scope = (sp.scope ?? "all_catalog").toLowerCase();
  const playlistKey: "all_catalog" | "releases" | "ext" =
    scope === "releases" ? "releases" : scope === "ext" ? "ext" : "all_catalog";

  // Settings and rollback date are independent; fetch them together.
  const [settingsRes, rollbackDate] = await Promise.all([
    args.context ? Promise.resolve({ data: args.context.settings }) : svc
      .from("user_settings")
      .select("dataset_mode,competitor_label_key")
      .eq("user_id", userId)
      .maybeSingle(),
    getRollbackDate(),
  ]);
  const settings = settingsRes.data;
  const { datasetMode, competitorLabelKey, competitorLabelName } = await resolveHomeDataset({
    svc, settings, labels: args.context?.shellContext.competitorLabels,
  });

  const rollbackRunDate = rollbackDate ? rollbackDataDateToRunDate(rollbackDate) : null;

  // The track snapshot date does not depend on playlist history or rollback.
  const latestTrackPromise = datasetMode === "competitor" && competitorLabelKey && !sp.xy_date
    ? fetchLatestCompetitorTrackRunDate(svc, rollbackRunDate) : Promise.resolve(null);
  const latestRowPromise = datasetMode === "competitor" && !competitorLabelKey
    ? Promise.resolve({ data: null, error: null })
    : cachedQuery<{ date: string } | null>(
    async () => {
      if (datasetMode === "competitor" && competitorLabelKey) {
        const comp = svc.schema("competitor");
        let playlistsQuery = comp.from("playlists").select("playlist_key").eq("is_active", true);
        if (competitorLabelKey !== ALL_COMPETITORS_KEY) playlistsQuery = playlistsQuery.eq("label_key", competitorLabelKey);
        const { data: playlists, error: plErr } = await playlistsQuery;
        if (plErr) return { data: null, error: plErr };
        const playlistKeys = ((playlists ?? []) as Array<{ playlist_key: string }>).map((p) => p.playlist_key).filter(Boolean);
        if (!playlistKeys.length) return { data: null, error: null };
        let q = comp.from("playlist_daily_stats").select("date").in("playlist_key", playlistKeys);
        if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
        return await q.order("date", { ascending: false }).limit(1).maybeSingle();
      }

      let q = svc.from("playlist_daily_stats").select("date").eq("playlist_key", playlistKey);
      if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
      return await q.order("date", { ascending: false }).limit(1).maybeSingle();
    },
    `home-scatter-latest-date-v1-${datasetMode}-${competitorLabelKey ?? "none"}-${playlistKey}-rb${rollbackDate ?? "live"}`,
    CACHE_TTL_1H,
  );

  const [{ data: latestRow }, latestTrackRunDate] = await Promise.all([latestRowPromise, latestTrackPromise]);

  const latestRunDate = latestRow?.date ?? null;
  const latestDataDate = latestRunDate ? dataDateFromRunDate(latestRunDate) : null;
  const { selectedDataDate, selectedRunDate } = await resolveHomeScatterSelection({
    svc,
    sp,
    datasetMode,
    competitorLabelKey,
    latestRunDate,
    latestDataDate,
    latestTrackRunDate,
    rollbackRunDate,
  });
  const scatter = await loadHomeScatterPoints({
    svc,
    datasetMode,
    competitorLabelKey,
    competitorLabelName,
    selectedRunDate,
  });

  return { points: scatter.points, errorMessage: scatter.errorMessage, dataDate: selectedDataDate };
}

type HomeDashboardLoadArgs = {
  sb: SupabaseClient;
  svc: Svc;
  userId: string;
  sp: HomeDashboardSearchParams;
  includeScatter?: boolean;
  includeDiagnostics?: boolean;
  /** Trim the load to what the diagnostics RPCs need (see loadHomeDiagnosticsDataForUser). */
  diagnosticsOnly?: boolean;
  /** Pre-fetched user_settings row (from getRequestAppContext) to skip the duplicate read. */
  settings?: Record<string, unknown> | null;
};

export async function loadHomeDashboardData(args: HomeDashboardLoadArgs): Promise<HomeDashboardServerProps> {
  return perfServerStep("loadHomeDashboardData", () => loadHomeDashboardDataImpl(args));
}

async function loadHomeDashboardDataImpl(args: HomeDashboardLoadArgs): Promise<HomeDashboardServerProps> {
  const { sb, svc, userId, sp } = args;
  const includeScatter = args.includeScatter ?? true;
  const includeDiagnostics = args.includeDiagnostics ?? true;
  const diagnosticsOnly = args.diagnosticsOnly ?? false;

  const legacyHistoryRequested = sp.legacy === "1";
  const maxRangeDays = legacyHistoryRequested ? 1200 : 365;
  let rangeDays = Math.max(7, Math.min(maxRangeDays, Number(sp.range ?? "30") || 30));
  if (sp.start && sp.end) {
    const start = new Date(`${sp.start}T00:00:00Z`);
    const end = new Date(`${sp.end}T00:00:00Z`);
    const calculatedDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
    rangeDays = Math.max(1, Math.min(maxRangeDays, calculatedDays));
  }

  const customRangeStart = sanitizeIsoDate(sp.start);
  const customRangeEnd = sanitizeIsoDate(sp.end);

  const scope = (sp.scope ?? "all_catalog").toLowerCase();
  const playlistKey: "all_catalog" | "releases" | "ext" =
    scope === "releases" ? "releases" : scope === "ext" ? "ext" : "all_catalog";

  // ---------------------------------------------------------------------------
  // Independent up-front fetches. These have no data dependencies on each other,
  // so we run them in parallel to shave several round-trips off the perceived
  // load time (especially noticeable after a competitor switch).
  // ---------------------------------------------------------------------------
  const userSettingsPromise = (async () => {
    // The page's request context already fetched this row — reuse it.
    if (args.settings !== undefined) return args.settings;
    try {
      const { data } = await sb
        .from("user_settings")
        .select(
          "hide_stale_override_annotations, artificial_streams_spike_ratio, artificial_streams_include_weekends_user, dataset_mode, competitor_label_key",
        )
        .eq("user_id", userId)
        .maybeSingle();
      return data as Record<string, unknown> | null;
    } catch {
      return null;
    }
  })();

  const healthConfigPromise = (async () => {
    try {
      const { data } = await svc
        .from("health_config")
        .select("key,value_numeric")
        .in("key", [
          "artificial_streams_spike_ratio",
          "artificial_streams_min_baseline",
          "artificial_streams_new_track_grace_days",
          "artificial_streams_threshold_crossing_max",
          "artificial_streams_include_weekends",
        ]);
      return (data ?? []) as Array<{ key?: string; value_numeric?: unknown }>;
    } catch {
      return [];
    }
  })();

  const overrideBusterPromise = (async () => {
    // Keep both analytics universes in the key because dataset mode is resolved in
    // parallel below. Each RPC is a cheap max(id) + count aggregate.
    const readOwnVersion = async () => {
      try {
        const { data } = await svc.rpc("spotibase_override_version");
        return typeof data === "string" && data ? data : "0";
      } catch {
        return "0";
      }
    };
    const readCompetitorVersion = async () => {
      try {
        const { data } = await svc.schema("competitor").rpc("spotibase_override_version");
        return typeof data === "string" && data ? data : "0";
      } catch {
        return "0";
      }
    };
    const [ownVersion, competitorVersion] = await Promise.all([
      readOwnVersion(),
      readCompetitorVersion(),
    ]);
    return `own${ownVersion}-comp${competitorVersion}`;
  })();

  const rollbackDatePromise = getRollbackDate();

  const playlistImagePromise =
    playlistKey === "all_catalog" || diagnosticsOnly
      ? Promise.resolve(null as string | null)
      : cachedQuery<{ spotify_playlist_image_url: string | null }>(
          async () =>
            await svc
              .from("playlists")
              .select("spotify_playlist_image_url")
              .eq("playlist_key", playlistKey)
              .maybeSingle(),
          `home-playlist-image-${playlistKey}`,
          CACHE_TTL_1H,
        ).then((r) => r.data?.spotify_playlist_image_url ?? null);

  const [uSettings, hcRows, overrideBuster, rollbackDate, playlistImageUrl] = await Promise.all([
    userSettingsPromise,
    healthConfigPromise,
    overrideBusterPromise,
    rollbackDatePromise,
    playlistImagePromise,
  ]);

  // Unpack user settings into the existing variable shape.
  let hideStaleAnnotations = false;
  let userArtificialSpikeRatio: number | null = null;
  let userIncludeWeekendsOverride: boolean | null = null;
  let datasetMode: "own" | "competitor" = "own";
  let competitorLabelKey: string | null = null;
  let competitorLabelName: string | null = null;
  if (uSettings) {
    datasetMode = normalizeDatasetMode(uSettings.dataset_mode);
    competitorLabelKey =
      typeof uSettings.competitor_label_key === "string" && uSettings.competitor_label_key.trim()
        ? (uSettings.competitor_label_key as string).trim()
        : null;
    hideStaleAnnotations = Boolean(uSettings.hide_stale_override_annotations);
    const ur = uSettings.artificial_streams_spike_ratio;
    if (ur != null && Number.isFinite(Number(ur))) userArtificialSpikeRatio = Number(ur);
    if (typeof uSettings.artificial_streams_include_weekends_user === "boolean") {
      userIncludeWeekendsOverride = uSettings.artificial_streams_include_weekends_user;
    }
  }

  // Apply health_config + user overrides.
  let artificialSpikeRatio = 1.25;
  let artificialMinBaseline = 50;
  let artificialGraceDays = 14;
  let artificialThresholdCrossing = 1500;
  let artificialIncludeWeekends = false;
  for (const row of hcRows) {
    const k = row.key;
    const v = row.value_numeric;
    if (v == null || !Number.isFinite(Number(v))) continue;
    const n = Number(v);
    if (k === "artificial_streams_spike_ratio") artificialSpikeRatio = n;
    if (k === "artificial_streams_min_baseline") artificialMinBaseline = n;
    if (k === "artificial_streams_new_track_grace_days") artificialGraceDays = Math.round(n);
    if (k === "artificial_streams_threshold_crossing_max") artificialThresholdCrossing = Math.round(n);
    if (k === "artificial_streams_include_weekends") artificialIncludeWeekends = Boolean(Math.round(n));
  }
  if (userArtificialSpikeRatio != null) artificialSpikeRatio = userArtificialSpikeRatio;
  if (userIncludeWeekendsOverride !== null) artificialIncludeWeekends = userIncludeWeekendsOverride;

  const rollbackRunDate = rollbackDate ? rollbackDataDateToRunDate(rollbackDate) : null;
  const historyEndRunDate = homeHistoryEndRunDate(customRangeEnd, rollbackRunDate);

  // Competitor name + playlists lookups are independent of each other, so run them in
  // parallel when we're in Competitor Mode.
  let competitorPlaylists: HomeDashboardServerProps["competitorPlaylists"] = [];
  let competitorDetailsPromise: Promise<void> | null = null;
  if (datasetMode === "competitor") {
    const isSpecificCompetitor =
      !!competitorLabelKey && competitorLabelKey !== ALL_COMPETITORS_KEY;

    const labelNamePromise: Promise<string | null> = (async () => {
      if (isSpecificCompetitor) {
        try {
          const { data: label } = await svc
            .schema("competitor")
            .from("labels")
            .select("display_name")
            .eq("label_key", competitorLabelKey!)
            .maybeSingle();
          return (label as { display_name?: string | null } | null)?.display_name ?? competitorLabelKey!;
        } catch {
          return competitorLabelKey;
        }
      }
      // "All Competitors" or unset — need the labels list to resolve a name + fallback key.
      try {
        const { data: labels } = await svc
          .schema("competitor")
          .from("labels")
          .select("label_key,display_name")
          .eq("is_active", true)
          .order("display_name", { ascending: true });
        const typedLabels = (labels ?? []) as Array<{ label_key: string; display_name: string }>;
        const resolvedKey =
          competitorLabelKey === ALL_COMPETITORS_KEY
            ? ALL_COMPETITORS_KEY
            : resolveCompetitorLabelKey(null, typedLabels);
        competitorLabelKey = resolvedKey;
        return resolvedKey === ALL_COMPETITORS_KEY
          ? "All Competitors"
          : typedLabels.find((label) => label.label_key === resolvedKey)?.display_name ?? resolvedKey;
      } catch {
        return null;
      }
    })();

    const playlistsPromise: Promise<HomeDashboardServerProps["competitorPlaylists"]> = isSpecificCompetitor && !diagnosticsOnly
      ? (async () => {
          try {
            const { data: plRows } = await svc
              .schema("competitor")
              .from("playlists")
              .select("playlist_key,display_name,spotify_playlist_image_url")
              .eq("label_key", competitorLabelKey!)
              .eq("is_active", true)
              .order("display_order", { ascending: true, nullsFirst: false })
              .order("display_name", { ascending: true });
            return (plRows ?? []).map(
              (p: {
                playlist_key?: unknown;
                display_name?: unknown;
                spotify_playlist_image_url?: unknown;
              }) => ({
                playlist_key: String(p.playlist_key ?? ""),
                display_name: String(p.display_name ?? p.playlist_key ?? "").trim(),
                spotify_playlist_image_url: (p.spotify_playlist_image_url ?? null) as string | null,
              }),
            );
          } catch {
            return [];
          }
        })()
      : Promise.resolve([]);

    competitorDetailsPromise = Promise.all([labelNamePromise, playlistsPromise]).then(([resolvedName, resolvedPlaylists]) => {
      competitorLabelName = resolvedName;
      competitorPlaylists = resolvedPlaylists;
    });
    // Unset/all-label selection may resolve the key; a specific key is already stable.
    if (!isSpecificCompetitor) await competitorDetailsPromise;
  }

  const historyResult = datasetMode === "competitor" && !competitorLabelKey
    ? { data: [] as PlaylistDailyStatsRow[], error: null }
    : await cachedQuery<PlaylistDailyStatsRow[]>(
    async () => {
      if (datasetMode === "competitor" && competitorLabelKey) {
        const comp = svc.schema("competitor");
        let playlistsQuery = comp
          .from("playlists")
          .select("playlist_key")
          .eq("is_active", true);
        if (competitorLabelKey !== ALL_COMPETITORS_KEY) playlistsQuery = playlistsQuery.eq("label_key", competitorLabelKey);
        const { data: playlists } = await playlistsQuery;
        const playlistKeys = ((playlists ?? []) as Array<{ playlist_key: string }>)
          .map((p) => p.playlist_key)
          .filter(Boolean);
        if (!playlistKeys.length) return { data: [], error: null };

        const buildQ = () => {
          let q = comp
            .from("playlist_daily_stats")
            .select("date,playlist_key,track_count,total_streams_cumulative,daily_streams_net,missing_streams_track_count")
            .in("playlist_key", playlistKeys);
          if (historyEndRunDate) q = q.lte("date", historyEndRunDate);
          return q;
        };
        // Diagnostics only needs the latest run date, not the full history window.
        const rowLimit = diagnosticsOnly ? playlistKeys.length : (rangeDays + 7) * playlistKeys.length;
        let res;
        try {
          const rows = await fetchPagesUpTo(rowLimit, (from, to) => buildQ().order("date", { ascending: false })
            .order("playlist_key", { ascending: true }).range(from, to));
          res = { data: rows, error: null };
        } catch (error) {
          res = { data: null, error: error as any };
        }
        return {
          data: aggregateCompetitorPlaylistHistory((res.data ?? []) as any).map((row) => ({
            ...row,
            est_revenue_total: null,
            est_revenue_daily_net: null,
          })),
          error: res.error,
        };
      }

      const buildQ = () => {
        let q = svc
          .from("playlist_daily_stats")
          .select("date,track_count,total_streams_cumulative,daily_streams_net,est_revenue_total,est_revenue_daily_net")
          .eq("playlist_key", playlistKey);
        if (historyEndRunDate) q = q.lte("date", historyEndRunDate);
        return q;
      };
      const rowLimit = diagnosticsOnly ? 1 : rangeDays + 7;
      try {
        const rows = await fetchPagesUpTo(rowLimit, (from, to) => buildQ().order("date", { ascending: false }).range(from, to));
        return { data: rows, error: null };
      } catch (error) {
        return { data: null, error: error as any };
      }
    },
    `home-playlist-stats-v6-${datasetMode}-${competitorLabelKey ?? "none"}-${playlistKey}-${diagnosticsOnly ? "diag" : rangeDays + 7}-end${customRangeEnd ?? "latest"}-ov${overrideBuster}-rb${rollbackDate ?? "live"}`,
    CACHE_TTL_1H,
  );

  await competitorDetailsPromise;

  let headerPlaylistImageUrl = playlistImageUrl;
  if (
    datasetMode === "competitor" &&
    competitorLabelKey &&
    competitorLabelKey !== ALL_COMPETITORS_KEY
  ) {
    const competitorImageUrl =
      competitorPlaylists.find((p) => p.spotify_playlist_image_url)?.spotify_playlist_image_url ?? null;
    if (competitorImageUrl) headerPlaylistImageUrl = competitorImageUrl;
  }

  let history = historyResult.data;
  let historyErr = historyResult.error;
  const legacyHistoryEnabled =
    legacyHistoryRequested && datasetMode === "own" && playlistKey === "all_catalog" && !diagnosticsOnly;
  let legacyHistoryFirstDate: string | null = null;
  let legacyHistoryLastDate: string | null = null;
  if (legacyHistoryEnabled) {
    const legacyResult = await cachedQuery<PlaylistDailyStatsRow[]>(
      async () => {
        const buildQ = () => {
          let q = svc
            .from("legacy_catalog_daily_stats")
            .select("date,track_count,total_streams_cumulative,daily_streams_net");
          if (historyEndRunDate) q = q.lte("date", historyEndRunDate);
          return q;
        };
        try {
          const rows = await fetchPagesUpTo(rangeDays + 7, (from, to) => buildQ().order("date", { ascending: false }).range(from, to));
          return { data: rows, error: null };
        } catch (error) {
          return { data: null, error: error as any };
        }
      },
      `home-legacy-catalog-history-v2-${rangeDays + 7}-end${customRangeEnd ?? "latest"}-rb${rollbackDate ?? "live"}`,
      CACHE_TTL_1H,
    );
    if (legacyResult.error) {
      historyErr = legacyResult.error;
    } else {
      const legacyRows = (legacyResult.data ?? []).map((row) => ({
        ...row,
        history_source: "archive" as const,
      }));
      legacyHistoryLastDate = legacyRows[0]?.date ?? null;
      legacyHistoryFirstDate = legacyRows[legacyRows.length - 1]?.date ?? null;
      const byDate = new Map<string, PlaylistDailyStatsRow>();
      for (const row of legacyRows) byDate.set(row.date, row);
      for (const row of history ?? []) byDate.set(row.date, { ...row, history_source: "live" });
      history = [...byDate.values()]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, rangeDays + 7);
    }
  }

  const latest = history && history.length > 0 ? history[0] : null;
  const latestRunDate = (latest as PlaylistDailyStatsRow | null)?.date ?? null;

  // Entity-playlist history (TG Total / P Total): extra columns in the hero
  // chart's CSV export. Own mode only; competitor mode has no entity playlists.
  const entityHistoryPromise: Promise<EntityHistoryRow[]> =
    datasetMode === "competitor" || diagnosticsOnly
      ? Promise.resolve([])
      : (async () => {
          try {
            const { data } = await cachedQuery(
              async () => {
                const { data: entityPlaylists } = await svc
                  .from("playlists")
                  .select("playlist_key,display_name")
                  .eq("playlist_type", "Entity");
                const rows = (entityPlaylists ?? []) as Array<{ playlist_key: string; display_name: string | null }>;
                if (!rows.length) return { data: [] as EntityHistoryRow[], error: null };
                const nameByKey = new Map(rows.map((p) => [p.playlist_key, (p.display_name ?? p.playlist_key).trim()]));
                const buildQ = () => {
                  let q = svc
                    .from("playlist_daily_stats")
                    .select("date,playlist_key,daily_streams_net,total_streams_cumulative")
                    .in("playlist_key", rows.map((p) => p.playlist_key));
                  if (historyEndRunDate) q = q.lte("date", historyEndRunDate);
                  return q;
                };
                let res;
                const rowLimit = (rangeDays + 7) * rows.length;
                try {
                  const allRows = await fetchPagesUpTo(rowLimit, (from, to) => buildQ().order("date", { ascending: false })
                    .order("playlist_key", { ascending: true }).range(from, to));
                  res = { data: allRows, error: null };
                } catch (error) {
                  res = { data: null, error: error as any };
                }
                return {
                  data: ((res.data ?? []) as Array<{ date: string; playlist_key: string; daily_streams_net: number | null; total_streams_cumulative: number | null }>).map((r) => ({
                    date: r.date,
                    name: nameByKey.get(r.playlist_key) ?? r.playlist_key,
                    daily_streams_net: r.daily_streams_net,
                    total_streams_cumulative: r.total_streams_cumulative,
                  })),
                  error: res.error,
                };
              },
              `home-entity-history-v2-${rangeDays + 7}-end${customRangeEnd ?? "latest"}-ov${overrideBuster}-rb${rollbackDate ?? "live"}`,
              CACHE_TTL_1H,
            );
            return data ?? [];
          } catch {
            return [];
          }
        })();

  const title =
    datasetMode === "competitor"
      ? competitorLabelName ?? competitorLabelKey ?? "Competitor"
      : playlistKey === "releases"
        ? "Releases"
        : playlistKey === "ext"
          ? "ext"
          : "All Catalog";

  const latestDataDate = latestRunDate ? dataDateFromRunDate(latestRunDate) : null;
  // A custom range ends the loaded history early; the date pickers still need the newest day with data.
  const newestAvailableRunDate = customRangeEnd && !diagnosticsOnly
    ? await fetchNewestHomeStatsRunDate({ svc, datasetMode, playlistKey, competitorLabelKey, rollbackRunDate })
    : null;
  const newestAvailableDataDate = newestAvailableRunDate && (!latestRunDate || newestAvailableRunDate > latestRunDate)
    ? dataDateFromRunDate(newestAvailableRunDate)
    : latestDataDate;

  /** Data dates for UI (matches Home date picker). RPC uses run dates — see spikeFilterRunStart/End. */
  let artificialSpikeDateStart: string | null = null;
  let artificialSpikeDateEnd: string | null = null;
  let spikeFilterRunStart: string | null = null;
  let spikeFilterRunEnd: string | null = null;
  if (customRangeStart && customRangeEnd) {
    artificialSpikeDateStart = customRangeStart;
    artificialSpikeDateEnd = customRangeEnd;
    if (datasetMode === "competitor") {
      spikeFilterRunStart = customRangeStart;
      spikeFilterRunEnd = customRangeEnd;
    } else {
      spikeFilterRunStart = addDaysISO(customRangeStart, SOT_DATA_LAG_DAYS);
      spikeFilterRunEnd = addDaysISO(customRangeEnd, SOT_DATA_LAG_DAYS);
    }
  } else if (latestRunDate && (datasetMode === "competitor" || latestDataDate)) {
    if (datasetMode === "competitor") {
      artificialSpikeDateEnd = latestRunDate;
      artificialSpikeDateStart = addDaysIso(latestRunDate, -(rangeDays - 1));
      spikeFilterRunEnd = latestRunDate;
      spikeFilterRunStart = addDaysIso(latestRunDate, -(rangeDays - 1));
    } else if (latestDataDate) {
      artificialSpikeDateEnd = latestDataDate;
      artificialSpikeDateStart = addDaysISO(latestDataDate, -(rangeDays - 1));
      spikeFilterRunEnd = latestRunDate;
      spikeFilterRunStart = addDaysIso(latestRunDate, -(rangeDays - 1));
    }
  }
  // ---------------------------------------------------------------------------
  // Scatter points, override annotations, and diagnostics only depend on the
  // history result and the sync-computed ranges above, so run them concurrently.
  // ---------------------------------------------------------------------------
  const scatterPromise = (async () => {
    if (diagnosticsOnly) {
      return {
        selectedDataDate: null as string | null,
        scatter: { points: [] as TrackStreamsXYPoint[], errorMessage: null as string | null },
      };
    }
    const { selectedDataDate, selectedRunDate } = await resolveHomeScatterSelection({
      svc,
      sp,
      datasetMode,
      competitorLabelKey,
      latestRunDate,
      latestDataDate,
      rollbackRunDate,
    });
    const scatter = includeScatter
      ? await loadHomeScatterPoints({
          svc,
          datasetMode,
          competitorLabelKey,
          competitorLabelName,
          selectedRunDate,
        })
      : { points: [] as TrackStreamsXYPoint[], errorMessage: null };
    return { selectedDataDate, scatter };
  })();

  let annotationMembershipError: string | null = null;
  const overrideAnnotationsPromise: Promise<ManualOverrideAnnotation[]> = (async () => {
    if (datasetMode === "competitor" || diagnosticsOnly) return [];
    const hist = ((history as PlaylistDailyStatsRow[] | null) ?? []) as PlaylistDailyStatsRow[];
    if (!hist.length) return [];
    const endRunDate = (hist[0]?.date ?? "").trim();
    const startRunDate = (hist[hist.length - 1]?.date ?? "").trim();
    if (!startRunDate || !endRunDate) return [];

    const { data: overrideRowsRaw } = await cachedQuery(
      async () => {
        let q = svc
          .from("track_daily_stream_overrides")
          .select("date,isrc,note")
          .gte("date", startRunDate)
          .lte("date", endRunDate);
        if (hideStaleAnnotations) q = q.not("note", "like", "stale-fix:%");
        return await q.order("date", { ascending: false }).limit(500);
      },
      `home-overrides-range-${playlistKey}-${startRunDate}-${endRunDate}-stale${hideStaleAnnotations ? "1" : "0"}`,
      CACHE_TTL_1H,
    );

    const overrideRows = (overrideRowsRaw ?? []) as TrackOverrideRow[];
    const isrcs = Array.from(new Set(overrideRows.map((r) => (r?.isrc ?? "").trim()).filter(Boolean)));
    if (!isrcs.length) return [];

    const metaPromise = fetchTrackMetaByIsrc(svc, isrcs);

    const membershipPromise = loadHomeAnnotationMemberships({ svc, playlistKey, startRunDate, endRunDate, isrcs });

    const [metaByIsrc, { data: membershipRowsRaw, error: membershipError }] = await Promise.all([metaPromise, membershipPromise]);
    if (membershipError) {
      annotationMembershipError = `Annotation membership data unavailable: ${membershipError.message}`;
      return [];
    }

    const membershipRows = (membershipRowsRaw ?? []) as PlaylistMembershipRow[];
    const membershipsByIsrc = new Map<string, PlaylistMembershipRow[]>();
    for (const m of membershipRows) {
      const key = (m?.isrc ?? "").trim();
      if (!key) continue;
      const arr = membershipsByIsrc.get(key) ?? [];
      arr.push(m);
      membershipsByIsrc.set(key, arr);
    }

    const out: ManualOverrideAnnotation[] = [];
    for (const o of overrideRows) {
      const d = (o?.date ?? "").trim();
      const isrc = (o?.isrc ?? "").trim();
      if (!d || !isrc) continue;
      if (!isIsoDateInRange({ d, start: startRunDate, end: endRunDate })) continue;

      const memberships = membershipsByIsrc.get(isrc) ?? [];
      const isActive = memberships.some((m) => isMembershipActiveAtDate(m, d));
      if (!isActive) continue;

      const meta = metaByIsrc.get(isrc) ?? null;
      const artist = meta?.spotify_artist_names?.[0] ?? null;
      const trackName = meta?.name ?? null;
      const annTitle =
        artist && trackName ? `${artist} - ${trackName}` : trackName ? trackName : artist ? artist : isrc;

      out.push({
        date: dataDateFromRunDate(d),
        title: annTitle,
        imageUrl: meta?.spotify_album_image_url ?? null,
        note: (o.note ?? "").trim() || `Manual override (ISRC: ${isrc})`,
      });
    }

    return out;
  })();

  const diagnosticsPromise = includeDiagnostics
    ? loadHomeDiagnostics({ svc, datasetMode, competitorLabelKey, playlistKey, latestRunDate, latestDataDate,
        artificialSpikeRatio, artificialMinBaseline, artificialGraceDays, artificialThresholdCrossing,
        artificialIncludeWeekends, spikeFilterRunStart, spikeFilterRunEnd, overrideBuster })
    : null;

  const [{ selectedDataDate, scatter }, overrideAnnotations, diagnosticsResults, entityHistory] = await Promise.all([
    scatterPromise,
    overrideAnnotationsPromise,
    diagnosticsPromise,
    entityHistoryPromise,
  ]);

  return {
    sp,
    datasetMode,
    competitorLabelKey,
    competitorPlaylists,
    playlistKey,
    title,
    rangeDays,
    legacyHistoryEnabled,
    legacyHistoryFirstDate,
    legacyHistoryLastDate,
    latest: latest as PlaylistDailyStatsRow | null,
    history: (history as PlaylistDailyStatsRow[] | null) ?? [],
    entityHistory,
    playlistImageUrl: headerPlaylistImageUrl,
    historyErrorMessage: [historyErr?.message, annotationMembershipError].filter(Boolean).join("; ") || null,
    trackScatterPoints: scatter.points,
    trackScatterErrorMessage: scatter.errorMessage,
    trackScatterDataDate: selectedDataDate,
    trackScatterDeferred: !includeScatter,
    latestRunDate,
    latestDataDate,
    newestAvailableDataDate,
    overrideAnnotations,
    artistWeekendDips: diagnosticsResults?.artistWeekendDips ?? [],
    trackWeekendDips: diagnosticsResults?.trackWeekendDips ?? [],
    negativeDailyStreams: diagnosticsResults?.negativeDailyStreams ?? [],
    artificialStreamSpikes: diagnosticsResults?.artificialStreamSpikes ?? [],
    homeDiagnosticsDeferred: !includeDiagnostics,
    homeDiagnosticsErrorMessage: diagnosticsResults?.errorMessage ?? null,
    artificialStreamSpikeRatio: artificialSpikeRatio,
    artificialMinBaseline: artificialMinBaseline,
    artificialIncludeWeekends,
    artificialSpikeDateStart,
    artificialSpikeDateEnd,
  };
}
