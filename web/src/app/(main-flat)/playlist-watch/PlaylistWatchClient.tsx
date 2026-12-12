"use client";

import { useNavigationRouter as useRouter } from "@/components/shell/useNavigationRouter";
import { Archive, ArchiveRestore, Bell, BellRing, ChevronDown, ChevronUp, Copy, ExternalLink, FolderPlus, Heart, Mail, Plus, Search, Trash2, User, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { EmptyState, GlassTable, TableCell, TableRow } from "@/components/ui/GlassTable";
import { PreviewableArtwork } from "@/components/ui/PreviewableArtwork";
import { Modal } from "@/components/ui/Modal";
import { Chip, ChipGroup } from "@/components/ui/Chip";
import { formatInt, formatDisplayDate } from "@/lib/format";
import { spotifyUserUrl } from "@/lib/playlistWatch/spotifyUserUrl";
import { showToast } from "@/lib/toast";
import { formatTooltipDateDaily } from "@/components/charts/chartUtils";
import { buildAlertPreview } from "@/lib/playlistWatch/alertPreview";
import { buildAlertRuleSaveValues } from "@/lib/playlistWatch/alertRulePayload";
import { CollectionMembershipModal, CollectionsManagerModal, ColorDot } from "./CollectionsDialogs";
import { applyBulkUpdates } from "./bulkUpdatesModel";
import { CollectionAnalytics, CollectionChips, StatusSwitch } from "./CollectionsSection";
import { COLLECTION_ALL, collectionUrlValue, effectiveStatusFilter, normalizeStatusFilter, resolveSelection, selectionIdSet, sortCollections, statusMapForSelection, type CollectionSelection, type PlaylistWatchCollection, type StatusFilter } from "./collectionsModel";
import { OwnerIdentity, ownerNameMatchesId } from "./OwnerIdentity";
import { FollowerSparkline, MetricTile, PlaylistFollowerChart, StatusIcon, TrendValue } from "./PlaylistWatchVisuals";
import { compareNullableMetric, effectiveSort, emptyAlertEditor, extractPlaylistIdForSummary, fmtDelta, formatCheckedAt, formatStatusDate, looksLikeSpotifyPlaylistInput, metricForSort, nextSortOnClick, type AlertEditorState, type ImportSummary, type OwnerModalTab, type OwnerProfile, type OwnerSpotifyPlaylistRow, type PlaylistWatchAlertEvent, type PlaylistWatchAlertRule, type PlaylistWatchFilter, type PlaylistWatchRow, type PlaylistWatchSort, type PlaylistWatchSortKey } from "./playlistWatchClientModel";

export type { PlaylistWatchRow } from "./playlistWatchClientModel";

export function PlaylistWatchClient({
  playlists,
  collections,
  initialCollection,
  initialStatus,
  isAdmin,
  includeArchived,
}: {
  playlists: PlaylistWatchRow[];
  collections: PlaylistWatchCollection[];
  initialCollection: string | null;
  initialStatus: string | null;
  isAdmin: boolean;
  includeArchived: boolean;
}) {
  const router = useRouter();
  const [bulkPlaylistInput, setBulkPlaylistInput] = useState("");
  const [bulkAddOpen, setBulkAddOpen] = useState(false);
  const [importSummary, setImportSummary] = useState<ImportSummary>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [archiveCandidateId, setArchiveCandidateId] = useState<string | null>(null);
  const [selectedOwnerId, setSelectedOwnerId] = useState<string | null>(null);
  const [ownerModalTab, setOwnerModalTab] = useState<OwnerModalTab>("tracked");
  const [ownerSpotifyPlaylists, setOwnerSpotifyPlaylists] = useState<OwnerSpotifyPlaylistRow[] | null>(null);
  const [ownerSpotifyTruncated, setOwnerSpotifyTruncated] = useState(false);
  const [ownerSpotifyLoading, setOwnerSpotifyLoading] = useState(false);
  const [ownerSpotifyError, setOwnerSpotifyError] = useState<string | null>(null);
  const [ownerProfile, setOwnerProfile] = useState<OwnerProfile | null>(null);
  // null until the user clicks a column header; then the default (per status view) applies.
  const [explicitSort, setExplicitSort] = useState<PlaylistWatchSort | null>(null);
  const [filter, setFilter] = useState<PlaylistWatchFilter>(includeArchived ? "archived" : "active");
  const [alertRules, setAlertRules] = useState<PlaylistWatchAlertRule[]>([]);
  const [alertEvents, setAlertEvents] = useState<PlaylistWatchAlertEvent[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsLoaded, setAlertsLoaded] = useState(false);
  const [alertEditor, setAlertEditor] = useState<AlertEditorState>(emptyAlertEditor);
  const [tableMode, setTableMode] = useState<"playlists" | "alerts">("playlists");
  const [rawCollection, setRawCollection] = useState<string | null>(initialCollection);
  const [rawStatus, setRawStatus] = useState<string | null>(initialStatus);
  const [collectionsManagerOpen, setCollectionsManagerOpen] = useState(false);
  const [membershipTarget, setMembershipTarget] = useState<{ ids: string[]; title: string } | null>(null);

  useEffect(() => {
    void loadAlertRules();
  }, []);

  useEffect(() => {
    if (!selectedOwnerId) {
      setOwnerModalTab("tracked");
      setOwnerSpotifyPlaylists(null);
      setOwnerSpotifyTruncated(false);
      setOwnerSpotifyError(null);
      setOwnerSpotifyLoading(false);
      setOwnerProfile(null);
      return;
    }
    setOwnerModalTab("tracked");
    setOwnerSpotifyPlaylists(null);
    setOwnerSpotifyTruncated(false);
    setOwnerSpotifyError(null);
    setOwnerSpotifyLoading(false);
    setOwnerProfile(null);
  }, [selectedOwnerId]);

  useEffect(() => {
    if (!selectedOwnerId) return;

    let cancelled = false;
    fetch(`/api/playlist-watch/owners/${encodeURIComponent(selectedOwnerId)}/profile`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok || !json.success) return null;
        return (json.data as { owner?: OwnerProfile | null })?.owner ?? null;
      })
      .then((profile) => {
        if (!cancelled && profile) setOwnerProfile(profile);
      })
      .catch(() => {
        /* avatar is optional */
      });

    return () => {
      cancelled = true;
    };
  }, [selectedOwnerId]);

  useEffect(() => {
    if (!selectedOwnerId || ownerModalTab !== "spotify") return;

    let cancelled = false;
    setOwnerSpotifyLoading(true);
    setOwnerSpotifyError(null);

    fetch(`/api/playlist-watch/owners/${encodeURIComponent(selectedOwnerId)}/playlists`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error ?? "Failed to load Spotify playlists");
        }
        return json.data as {
          playlists: OwnerSpotifyPlaylistRow[];
          truncated?: boolean;
          owner?: OwnerProfile | null;
        };
      })
      .then((data) => {
        if (cancelled) return;
        setOwnerSpotifyPlaylists(data?.playlists ?? []);
        setOwnerSpotifyTruncated(Boolean(data?.truncated));
        setOwnerProfile(data?.owner ?? null);
      })
      .catch((error) => {
        if (cancelled) return;
        setOwnerSpotifyPlaylists([]);
        setOwnerSpotifyError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setOwnerSpotifyLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedOwnerId, ownerModalTab]);

  async function addPlaylistFromOwnerTab(playlistId: string) {
    setBusyKey(`add-${playlistId}`);
    setMessage(null);
    try {
      await postPlaylist(playlistId);
      showToast("Playlist added to watchlist", "success");
      setOwnerSpotifyPlaylists((rows) =>
        rows
          ? rows.map((row) =>
              row.spotifyPlaylistId === playlistId
                ? { ...row, isTracked: true, watchStatus: "active" as const }
                : row,
            )
          : rows,
      );
      router.refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setBusyKey(null);
    }
  }

  const activeCount = useMemo(() => playlists.filter((p) => p.watchStatus !== "archived").length, [playlists]);
  const favoriteCount = useMemo(() => playlists.filter((p) => p.isFavorite && p.watchStatus !== "archived").length, [playlists]);
  const archivedCount = useMemo(() => playlists.filter((p) => p.watchStatus === "archived").length, [playlists]);
  const orderedCollections = useMemo(() => sortCollections(collections), [collections]);
  // Chips for empty collections and an empty Unassigned disappear; a stale choice falls back to All.
  const collectionSelection: CollectionSelection = useMemo(
    () => resolveSelection(rawCollection, playlists, collections),
    [rawCollection, collections, playlists],
  );
  const statusFilter: StatusFilter = useMemo(
    () => (filter === "archived" ? "all" : effectiveStatusFilter(normalizeStatusFilter(rawStatus), collectionSelection, collections.length > 0)),
    [rawStatus, collectionSelection, filter, collections.length],
  );
  useEffect(() => {
    if (collections.length > 0 || !rawStatus) return;
    setRawStatus(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("status");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, [collections.length, rawStatus]);
  const scopedStatuses = useMemo(
    () => statusMapForSelection(collections, collectionSelection),
    [collections, collectionSelection],
  );
  const sort = useMemo(() => effectiveSort(explicitSort, statusFilter), [explicitSort, statusFilter]);
  const collectionIdSet = useMemo(
    () => selectionIdSet(playlists, collections, collectionSelection),
    [playlists, collections, collectionSelection],
  );
  const collectionsByPlaylist = useMemo(() => {
    const map = new Map<string, PlaylistWatchCollection[]>();
    for (const collection of orderedCollections) {
      for (const id of collection.playlistIds) map.set(id, [...(map.get(id) ?? []), collection]);
    }
    return map;
  }, [orderedCollections]);
  const filteredPlaylists = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const inCollection = (collectionIdSet
      ? playlists.filter((p) => collectionIdSet.has(p.spotifyPlaylistId))
      : playlists
    ).filter((p) => statusFilter === "all" || scopedStatuses.get(p.spotifyPlaylistId)?.status === statusFilter);
    const byMode =
      filter === "favorites"
        ? inCollection.filter((p) => p.isFavorite && p.watchStatus !== "archived")
        : filter === "archived"
          ? inCollection.filter((p) => p.watchStatus === "archived")
          : inCollection.filter((p) => p.watchStatus !== "archived");
    if (!q) return byMode;
    return byMode.filter((p) =>
      [
        p.displayName,
        p.ownerName,
        p.ownerSpotifyId,
        p.spotifyPlaylistId,
        p.lastCheckStatus,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q)),
    );
  }, [filter, playlists, searchQuery, collectionIdSet, statusFilter, scopedStatuses]);
  const sortedPlaylists = useMemo(() => {
    return [...filteredPlaylists].sort((a, b) =>
      compareNullableMetric(metricForSort(a, sort.key), metricForSort(b, sort.key), sort.dir),
    );
  }, [filteredPlaylists, sort]);

  function toggleSort(key: PlaylistWatchSortKey) {
    setExplicitSort(nextSortOnClick(sort, key));
  }

  function sortIndicator(key: PlaylistWatchSortKey) {
    if (key !== sort.key) return null;
    return sort.dir === "asc" ? (
      <ChevronUp className="ml-1 inline h-3 w-3 opacity-60" aria-hidden />
    ) : (
      <ChevronDown className="ml-1 inline h-3 w-3 opacity-60" aria-hidden />
    );
  }
  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.spotifyPlaylistId === selectedPlaylistId) ?? null,
    [playlists, selectedPlaylistId],
  );
  const archiveCandidate = useMemo(
    () => playlists.find((p) => p.spotifyPlaylistId === archiveCandidateId) ?? null,
    [playlists, archiveCandidateId],
  );
  const selectedOwnerPlaylists = useMemo(
    () => playlists.filter((p) => p.ownerSpotifyId && p.ownerSpotifyId === selectedOwnerId),
    [playlists, selectedOwnerId],
  );
  const selectedOwnerName = selectedOwnerPlaylists[0]?.ownerName ?? selectedOwnerId;
  const selectedOwnerStats = useMemo(() => {
    const totalFollowers = selectedOwnerPlaylists.reduce((sum, playlist) => sum + (playlist.latestFollowerCount ?? 0), 0);
    const topPlaylist = [...selectedOwnerPlaylists].sort((a, b) => (b.latestFollowerCount ?? 0) - (a.latestFollowerCount ?? 0))[0] ?? null;
    return {
      totalFollowers,
      tracked: selectedOwnerPlaylists.length,
      favorites: selectedOwnerPlaylists.filter((playlist) => playlist.isFavorite).length,
      topPlaylist,
    };
  }, [selectedOwnerPlaylists]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visibleIds = useMemo(() => sortedPlaylists.map((playlist) => playlist.spotifyPlaylistId), [sortedPlaylists]);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id));
  const selectedPlaylists = useMemo(
    () => playlists.filter((playlist) => selectedSet.has(playlist.spotifyPlaylistId)),
    [playlists, selectedSet],
  );

  useEffect(() => {
    setSelectedIds((ids) => ids.filter((id) => playlists.some((playlist) => playlist.spotifyPlaylistId === id)));
  }, [playlists]);

  async function postPlaylist(input: string) {
    const res = await fetch("/api/playlist-watch/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playlist: input }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error ?? "Failed to add playlist");
  }

  async function addPlaylists(e?: React.FormEvent) {
    e?.preventDefault();
    const rawInput = bulkPlaylistInput;
    const entries = rawInput
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
    const uniqueEntries = Array.from(new Set(entries));

    if (uniqueEntries.length === 0) return;
    const invalidEntry = uniqueEntries.find((entry) => !looksLikeSpotifyPlaylistInput(entry));
    if (invalidEntry) {
      setMessage("Paste a Spotify playlist URL, URI, or playlist ID.");
      return;
    }

    setBusyKey("add");
    setMessage(null);
    setImportSummary(null);
    try {
      const existingIds = new Set(playlists.map((playlist) => playlist.spotifyPlaylistId));
      const summary: ImportSummary = { added: 0, alreadyTracked: 0, failed: [] };

      for (const entry of uniqueEntries) {
        const playlistId = extractPlaylistIdForSummary(entry);
        if (playlistId && existingIds.has(playlistId)) {
          summary.alreadyTracked += 1;
          continue;
        }
        try {
          await postPlaylist(entry);
          summary.added += 1;
        } catch (error) {
          summary.failed.push({
            input: entry,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      setImportSummary(summary);
      if (summary.failed.length === 0) {
        setBulkPlaylistInput("");
      }
      showToast(
        `${summary.added} added, ${summary.alreadyTracked} already tracked, ${summary.failed.length} failed`,
        summary.failed.length ? "warning" : "success",
      );
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyKey(null);
    }
  }

  async function patchPlaylist(playlistId: string, body: Record<string, unknown>, refresh = true) {
    setBusyKey(`${playlistId}:${body.action}`);
    setMessage(null);
    try {
      const res = await fetch(`/api/playlist-watch/playlists/${encodeURIComponent(playlistId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? "Update failed");
      if (refresh) router.refresh();
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusyKey(null);
    }
  }

  async function patchSelected(bodyForPlaylist: (playlist: PlaylistWatchRow) => Record<string, unknown>, successMessage: string) {
    if (selectedPlaylists.length === 0) return;
    setBusyKey("bulk");
    setMessage(null);
    try {
      const failedIds = await applyBulkUpdates(selectedPlaylists, (playlist) =>
        patchPlaylist(playlist.spotifyPlaylistId, bodyForPlaylist(playlist), false),
      );
      if (failedIds.length === 0) showToast(successMessage, "success");
      else showToast(`${selectedPlaylists.length - failedIds.length} updated, ${failedIds.length} failed`, "warning");
      setSelectedIds(failedIds);
      if (failedIds.length) setMessage(`${failedIds.length} playlist update${failedIds.length === 1 ? "" : "s"} failed. Failed playlists remain selected for retry.`);
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyKey(null);
    }
  }

  function toggleSelected(playlistId: string) {
    setSelectedIds((ids) =>
      ids.includes(playlistId) ? ids.filter((id) => id !== playlistId) : [...ids, playlistId],
    );
  }

  function toggleVisibleSelection() {
    setSelectedIds((ids) => {
      if (allVisibleSelected) return ids.filter((id) => !visibleIds.includes(id));
      return Array.from(new Set([...ids, ...visibleIds]));
    });
  }

  async function copyPlaylistUrl(playlist: PlaylistWatchRow) {
    const url = playlist.spotifyUrl ?? `https://open.spotify.com/playlist/${playlist.spotifyPlaylistId}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Playlist URL copied to clipboard", "success");
    } catch {
      showToast("Could not copy playlist URL", "error");
    }
  }

  function selectFilter(nextFilter: PlaylistWatchFilter) {
    setFilter(nextFilter);
    const params = new URLSearchParams();
    if (nextFilter === "archived") params.set("archived", "1");
    if (collectionSelection !== COLLECTION_ALL) params.set("collection", collectionUrlValue(collectionSelection, collections));
    const chosenStatus = normalizeStatusFilter(rawStatus);
    if (chosenStatus !== "all") params.set("status", chosenStatus);
    const query = params.toString();
    if (nextFilter === "archived" && !includeArchived) {
      router.push(`/playlist-watch?${query}`);
    } else if (nextFilter !== "archived" && includeArchived) {
      router.push(`/playlist-watch${query ? `?${query}` : ""}`);
    }
  }

  function selectStatus(next: StatusFilter) {
    setRawStatus(next);
    const url = new URL(window.location.href);
    if (next === "all") url.searchParams.delete("status");
    else url.searchParams.set("status", next);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }

  function selectCollection(next: CollectionSelection) {
    setRawCollection(next);
    // Keep the choice in the URL (shareable, survives refresh) without a server round trip.
    const url = new URL(window.location.href);
    if (next === COLLECTION_ALL) url.searchParams.delete("collection");
    else url.searchParams.set("collection", collectionUrlValue(next, collections));
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }

  function refreshAfterCollectionChange() {
    router.refresh();
  }

  async function loadAlertRules() {
    setAlertsLoading(true);
    try {
      const res = await fetch("/api/playlist-watch/alerts", { method: "GET" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? "Failed to load alert settings");
      setAlertRules(json.data?.rules ?? []);
      setAlertEvents(json.data?.events ?? []);
      setAlertsLoaded(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setAlertsLoading(false);
    }
  }

  function playlistAlertRules(playlistId: string) {
    return alertRules.filter((rule) => rule.playlistIds.includes(playlistId));
  }

  function recentPlaylistAlert(playlistId: string) {
    return alertEvents.find((event) => event.spotify_playlist_id === playlistId && event.status === "sent") ?? null;
  }

  function openAlertEditor(playlistId: string | null, rule?: PlaylistWatchAlertRule) {
    const playlist = playlistId ? playlists.find((row) => row.spotifyPlaylistId === playlistId) : null;
    setAlertEditor({
      open: true,
      playlistId,
      playlistIds: rule?.playlistIds ?? (playlistId ? [playlistId] : []),
      editingRuleId: rule?.id ?? null,
      recipientEmail: rule?.recipientEmail ?? "",
      ruleName: rule?.ruleName ?? (playlist ? `${playlist.displayName} spike alert` : "Playlist follower spike"),
      isActive: rule?.isActive ?? true,
      minAbsoluteJump: rule ? (rule.minAbsoluteJump === null ? "" : String(rule.minAbsoluteJump)) : "500",
      minPercentJump: rule ? (rule.minPercentJump === null ? "" : String(rule.minPercentJump)) : "25",
      comparisonWindowDays: String(rule?.comparisonWindowDays ?? 7),
      scope: playlistId ? "playlist" : "all",
    });
    if (!alertsLoaded && !alertsLoading) void loadAlertRules();
  }

  async function saveAlertRule(e?: React.FormEvent) {
    e?.preventDefault();
    const recipientEmail = alertEditor.recipientEmail.trim();
    const { minAbsoluteJump, minPercentJump, playlistIds } = buildAlertRuleSaveValues(alertEditor);
    const comparisonWindowDays = Math.max(1, Math.min(30, Math.round(Number(alertEditor.comparisonWindowDays) || 7)));
    if (!recipientEmail) {
      setMessage("Add a recipient email for the alert.");
      return;
    }
    if (!minAbsoluteJump && !minPercentJump) {
      setMessage("Add at least one follower jump threshold.");
      return;
    }

    setBusyKey("alert-save");
    setMessage(null);
    try {
      const endpoint = alertEditor.editingRuleId
        ? `/api/playlist-watch/alerts/${alertEditor.editingRuleId}`
        : "/api/playlist-watch/alerts";
      const res = await fetch(endpoint, {
        method: alertEditor.editingRuleId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientEmail,
          ruleName: alertEditor.ruleName,
          isActive: alertEditor.isActive,
          minAbsoluteJump,
          minPercentJump,
          comparisonWindowDays,
          playlistIds,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? "Failed to save alert");
      router.refresh();
      await loadAlertRules();
      setAlertEditor(emptyAlertEditor);
      showToast("Alert settings saved", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyKey(null);
    }
  }

  async function deleteAlertRule(ruleId: number) {
    setBusyKey(`alert-delete-${ruleId}`);
    setMessage(null);
    try {
      const res = await fetch(`/api/playlist-watch/alerts/${ruleId}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? "Failed to delete alert");
      router.refresh();
      await loadAlertRules();
      showToast("Alert deleted", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyKey(null);
    }
  }

  async function sendTestAlertEmail() {
    const recipientEmail = alertEditor.recipientEmail.trim();
    if (!recipientEmail) {
      setMessage("Add an email address before sending a test.");
      return;
    }
    setBusyKey("alert-test");
    setMessage(null);
    try {
      const res = await fetch("/api/playlist-watch/alerts/test-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientEmail }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? "Failed to send test email");
      showToast("Test email sent", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyKey(null);
    }
  }

  const alertPreview = useMemo(() => {
    if (!alertEditor.playlistId) return null;
    const playlist = playlists.find((row) => row.spotifyPlaylistId === alertEditor.playlistId);
    if (!playlist) return null;
    const minAbsoluteJump = alertEditor.minAbsoluteJump.trim() ? Number(alertEditor.minAbsoluteJump) : null;
    const minPercentJump = alertEditor.minPercentJump.trim() ? Number(alertEditor.minPercentJump) : null;
    if (!minAbsoluteJump && !minPercentJump) return null;
    return buildAlertPreview({
      history: playlist.history,
      minAbsoluteJump,
      minPercentJump,
      comparisonWindowDays: Number(alertEditor.comparisonWindowDays) || 7,
    });
  }, [
    alertEditor.comparisonWindowDays,
    alertEditor.minAbsoluteJump,
    alertEditor.minPercentJump,
    alertEditor.playlistId,
    playlists,
  ]);

  return (
    <div className="space-y-4 [&_a]:cursor-pointer [&_button:not(:disabled)]:cursor-pointer [&_button:disabled]:cursor-not-allowed [&_input[type='checkbox']]:cursor-pointer">
      <div className="sb-card min-w-0 space-y-3 p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <ChipGroup segmented aria-label="Playlist watch filters">
              <Chip segmented selected={filter === "active"} onClick={() => selectFilter("active")}>
                Active <span className="font-mono opacity-70">{formatInt(activeCount)}</span>
              </Chip>
              <Chip segmented selected={filter === "favorites"} onClick={() => selectFilter("favorites")}>
                Favorites <span className="font-mono opacity-70">{formatInt(favoriteCount)}</span>
              </Chip>
              <Chip segmented selected={filter === "archived"} onClick={() => selectFilter("archived")}>
                Archived {includeArchived ? <span className="font-mono opacity-70">{formatInt(archivedCount)}</span> : null}
              </Chip>
            </ChipGroup>
            {filter === "archived" ? (
              <div className="hidden text-xs sm:block" style={{ color: "var(--sb-muted)" }}>
                Archived playlists keep their history but are not tracked.
              </div>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTableMode((mode) => (mode === "alerts" ? "playlists" : "alerts"));
                if (!alertsLoaded && !alertsLoading) void loadAlertRules();
              }}
              className="sb-ring inline-flex h-9 items-center gap-2 rounded-lg bg-white/60 px-3 text-sm font-semibold hover:bg-white/80 dark:bg-white/10 dark:hover:bg-white/15"
              style={{ color: "var(--sb-text)" }}
              title={tableMode === "alerts" ? "Show playlist table" : "Show alert history"}
            >
              <BellRing className="h-4 w-4" aria-hidden />
              <span>{tableMode === "alerts" ? "Playlists" : "Alert history"}</span>
              {alertRules.length > 0 ? (
                <span className="rounded bg-black/10 px-1.5 py-0.5 font-mono text-[10px] dark:bg-white/15">
                  {formatInt(alertRules.filter((rule) => rule.isActive).length)}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => openAlertEditor(null)}
              className="sb-ring grid h-9 w-9 place-items-center rounded-lg bg-white/60 hover:bg-white/80 dark:bg-white/10 dark:hover:bg-white/15"
              style={{ color: "var(--sb-text)" }}
              title="Create notification alert"
              aria-label="Create notification alert"
            >
              <Bell className="h-4 w-4" aria-hidden />
            </button>
          {isAdmin ? (
            <button
              type="button"
              disabled={busyKey === "add"}
              onClick={() => {
                setImportSummary(null);
                if (message) setMessage(null);
                setBulkAddOpen(true);
              }}
              className="sb-ring inline-flex h-9 shrink-0 items-center gap-2 rounded-lg px-3.5 text-sm font-semibold transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--sb-accent)] disabled:opacity-40"
              style={{
                background: "var(--sb-accent)",
                color: "var(--sb-accent-text,#000)",
                boxShadow: "var(--sb-shadow-compact)",
              }}
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden />
              <span>{busyKey === "add" ? "Adding..." : "Add playlists"}</span>
            </button>
          ) : null}
          </div>
        </div>
        {tableMode === "playlists" ? (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-[color:var(--sb-border)] pt-3">
            <CollectionChips
              rows={playlists}
              collections={collections}
              selection={collectionSelection}
              onSelect={selectCollection}
              onManage={() => setCollectionsManagerOpen(true)}
            />
            {filter !== "archived" && collectionSelection !== "unassigned" && collections.length > 0 ? (
              <StatusSwitch
                rows={playlists}
                collections={collections}
                selection={collectionSelection}
                status={statusFilter}
                onChange={selectStatus}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {tableMode === "playlists" ? (
        <div className="space-y-4">
          {filter !== "archived" ? (
            <CollectionAnalytics
              rows={playlists}
              collections={collections}
              selection={collectionSelection}
              status={statusFilter}
              onSelect={selectCollection}
            />
          ) : null}
        </div>
      ) : null}

      {message ? (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-200">
          {message}
        </div>
      ) : null}

      {filter === "archived" ? (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-100">
          Archived playlists keep their saved history, but the daily follower job skips them until they are unarchived.
        </div>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="sb-ring flex h-9 min-w-0 items-center gap-2 rounded-lg bg-white/60 px-3 sm:w-[360px] dark:bg-white/10">
          <Search className="h-4 w-4 shrink-0" style={{ color: "var(--sb-muted)" }} />
          <input
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search playlist, owner, ID, or status"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-black/35 dark:placeholder:text-white/35"
            style={{ color: "var(--sb-text)" }}
          />
          {searchQuery ? (
            <button type="button" title="Clear search" onClick={() => setSearchQuery("")} className="opacity-70 hover:opacity-100">
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        {selectedIds.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span style={{ color: "var(--sb-muted)" }}>{selectedIds.length} selected</span>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => patchSelected((playlist) => ({ action: "favorite", is_favorite: !playlist.isFavorite }), "Favorites updated")}
              className="sb-ring rounded-lg px-2.5 py-1.5 font-medium hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
            >
              Toggle favorite
            </button>
            {collections.length > 0 ? (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => setMembershipTarget({ ids: selectedIds, title: `${selectedIds.length} selected playlists` })}
                className="sb-ring rounded-lg px-2.5 py-1.5 font-medium hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
              >
                Collections
              </button>
            ) : null}
            {isAdmin ? (
              filter === "archived" ? (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => patchSelected(() => ({ action: "unarchive" }), "Selected playlists unarchived")}
                  className="sb-ring rounded-lg px-2.5 py-1.5 font-medium hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
                >
                  Unarchive
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => patchSelected(() => ({ action: "archive" }), "Selected playlists archived")}
                  className="sb-ring rounded-lg px-2.5 py-1.5 font-medium text-red-600 hover:bg-red-500/10 disabled:opacity-40"
                >
                  Archive
                </button>
              )
            ) : null}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="sb-ring rounded-lg px-2.5 py-1.5 font-medium hover:bg-black/5 dark:hover:bg-white/10"
            >
              Clear
            </button>
          </div>
        ) : null}
      </div>

      <CollectionsManagerModal
        open={collectionsManagerOpen}
        onClose={() => setCollectionsManagerOpen(false)}
        collections={collections}
        onChanged={refreshAfterCollectionChange}
      />
      {membershipTarget ? (
        <CollectionMembershipModal
          playlistIds={membershipTarget.ids}
          title={membershipTarget.title}
          collections={collections}
          onClose={() => setMembershipTarget(null)}
          onChanged={refreshAfterCollectionChange}
          onManage={() => {
            setMembershipTarget(null);
            setCollectionsManagerOpen(true);
          }}
        />
      ) : null}

      <Modal
        open={bulkAddOpen}
        onClose={() => setBulkAddOpen(false)}
        title="Add playlists"
        subtitle="Paste one Spotify playlist URL, URI, or ID per line. Commas work too."
        maxWidthClassName="max-w-2xl"
        headerActions={
          <button
            type="button"
            disabled={busyKey === "add" || !bulkPlaylistInput.trim()}
            onClick={() => addPlaylists()}
            className="sb-ring rounded-lg bg-black px-3 py-1.5 text-xs font-semibold text-white hover:bg-black/80 disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-white/85"
          >
            {busyKey === "add" ? "Adding..." : "Add"}
          </button>
        }
      >
        <form onSubmit={addPlaylists} className="space-y-3">
          <textarea
            autoFocus
            value={bulkPlaylistInput}
            onChange={(event) => {
              setBulkPlaylistInput(event.target.value);
              if (message) setMessage(null);
            }}
            placeholder={[
              "https://open.spotify.com/playlist/...",
              "spotify:playlist:...",
              "37i9dQZF1DXcBWIGoYBM5M",
            ].join("\n")}
            className="sb-ring min-h-56 w-full resize-y rounded-lg bg-white/60 px-3 py-3 font-mono text-sm outline-none transition placeholder:text-black/35 focus:ring-2 focus:ring-[var(--sb-accent)] dark:bg-white/10 dark:placeholder:text-white/35"
            style={{ color: "var(--sb-text)" }}
          />
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs" style={{ color: "var(--sb-muted)" }}>
              {bulkPlaylistInput.split(/[\n,]+/).filter((entry) => entry.trim()).length || 0} playlist
              {bulkPlaylistInput.split(/[\n,]+/).filter((entry) => entry.trim()).length === 1 ? "" : "s"} ready
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setBulkAddOpen(false)}
                className="sb-ring rounded-lg px-3 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === "add" || !bulkPlaylistInput.trim()}
                className="sb-ring rounded-lg bg-black px-3 py-2 text-sm font-semibold text-white hover:bg-black/80 disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-white/85"
              >
                {busyKey === "add" ? "Adding..." : "Add playlists"}
              </button>
            </div>
          </div>
          {importSummary ? (
            <div className="rounded-lg border p-3 text-sm" style={{ borderColor: "var(--sb-border)", background: "var(--sb-surface)" }}>
              <div className="font-medium">Import result</div>
              <div className="mt-1 text-xs" style={{ color: "var(--sb-muted)" }}>
                {importSummary.added} added, {importSummary.alreadyTracked} already tracked, {importSummary.failed.length} failed.
              </div>
              {importSummary.failed.length > 0 ? (
                <div className="mt-2 max-h-28 space-y-1 overflow-auto text-xs">
                  {importSummary.failed.map((failure) => (
                    <div key={failure.input} className="rounded border border-red-500/20 bg-red-500/10 px-2 py-1">
                      <span className="font-mono">{failure.input}</span>
                      <span className="ml-2 text-red-700 dark:text-red-200">{failure.error}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </form>
      </Modal>

      {tableMode === "alerts" ? (
        <GlassTable
          headers={[
            "Date",
            "Playlist",
            { label: "Jump", align: "right" },
            { label: "Baseline", align: "right" },
            { label: "Current", align: "right" },
            "Recipient",
            "Status",
          ]}
          maxBodyHeightClassName="max-h-[680px]"
        >
          {alertEvents.length === 0 ? (
            <EmptyState
              colSpan={7}
              message="No alert history yet."
              description="Triggered Playlist Watch notifications will appear here after the daily job runs."
            />
          ) : (
            alertEvents.map((event) => {
              const playlist = playlists.find((row) => row.spotifyPlaylistId === event.spotify_playlist_id);
              return (
                <TableRow key={event.id}>
                  <TableCell>
                    <span className="font-mono text-xs">{formatDisplayDate(event.run_date)}</span>
                  </TableCell>
                  <TableCell>
                    <button
                      type="button"
                      disabled={!event.spotify_playlist_id}
                      onClick={() => event.spotify_playlist_id && setSelectedPlaylistId(event.spotify_playlist_id)}
                      className="max-w-[280px] truncate text-left text-sm font-medium hover:underline disabled:hover:no-underline"
                    >
                      {playlist?.displayName ?? event.spotify_playlist_id ?? "Unknown playlist"}
                    </button>
                  </TableCell>
                  <TableCell numeric>
                    +{formatInt(event.absolute_jump)}
                    {event.percent_jump !== null ? (
                      <span className="ml-1 text-[11px]" style={{ color: "var(--sb-muted)" }}>
                        {Number(event.percent_jump).toFixed(1)}%
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell numeric>{formatInt(event.baseline_count)}</TableCell>
                  <TableCell numeric>{formatInt(event.current_count)}</TableCell>
                  <TableCell>
                    <span className="block max-w-[220px] truncate text-xs">{event.recipient_email}</span>
                  </TableCell>
                  <TableCell>
                    <span className={event.status === "sent" ? "text-emerald-600 dark:text-emerald-300" : "text-red-600 dark:text-red-300"}>
                      {event.status}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </GlassTable>
      ) : (
      <GlassTable
        headers={[
          {
            label: (
              <input
                type="checkbox"
                aria-label="Select visible playlists"
                checked={allVisibleSelected}
                onChange={toggleVisibleSelection}
                className="h-3.5 w-3.5 accent-[var(--sb-accent)]"
              />
            ),
            className: "w-8",
          },
          "Playlist",
          {
            label: (
              <button type="button" className="sb-link-hover" onClick={() => toggleSort("followers")}>
                FOLLOWERS{sortIndicator("followers")}
              </button>
            ),
            align: "right",
          },
          {
            label: (
              <button type="button" className="sb-link-hover" onClick={() => toggleSort("delta1d")}>
                1D{sortIndicator("delta1d")}
              </button>
            ),
            align: "right",
          },
          {
            label: (
              <button type="button" className="sb-link-hover" onClick={() => toggleSort("delta7d")}>
                7D{sortIndicator("delta7d")}
              </button>
            ),
            align: "right",
          },
          {
            label: (
              <button type="button" className="sb-link-hover" onClick={() => toggleSort("delta30d")}>
                30D{sortIndicator("delta30d")}
              </button>
            ),
            align: "right",
          },
          { label: "Sparkline (14d)", align: "center" },
          { label: "", align: "right" },
        ]}
        maxBodyHeightClassName="max-h-[680px]"
      >
        {sortedPlaylists.length === 0 ? (
          <EmptyState
            colSpan={8}
            message={
              filter === "favorites"
                ? "No favorite playlists yet."
                : filter === "archived"
                  ? "No archived playlists found."
                  : "No active playlists found."
            }
            description={filter === "archived" ? "Archived playlists appear here after you choose Archive on a row." : undefined}
          />
        ) : (
          sortedPlaylists.map((playlist) => (
            (() => {
              const recentAlert = recentPlaylistAlert(playlist.spotifyPlaylistId);
              const scopedStatus = scopedStatuses.get(playlist.spotifyPlaylistId);
              return (
            <TableRow
              key={playlist.spotifyPlaylistId}
              className={[
                "cursor-pointer",
                playlist.watchStatus === "archived" ? "opacity-75" : "",
              ].filter(Boolean).join(" ")}
              style={playlist.watchStatus === "archived" ? { boxShadow: "inset 3px 0 0 rgba(239, 68, 68, 0.65)" } : undefined}
              onClick={(event) => {
                if ((event.target as HTMLElement).closest("[data-row-action]")) return;
                setSelectedPlaylistId(playlist.spotifyPlaylistId);
              }}
            >
              <TableCell align="center">
                <input
                  type="checkbox"
                  aria-label={`Select ${playlist.displayName}`}
                  checked={selectedSet.has(playlist.spotifyPlaylistId)}
                  data-row-action
                  onChange={() => toggleSelected(playlist.spotifyPlaylistId)}
                  className="h-3.5 w-3.5 accent-[var(--sb-accent)]"
                />
              </TableCell>
              <TableCell>
                <div className="flex min-w-[260px] items-center gap-3">
                  {playlist.imageUrl ? (
                    <PreviewableArtwork src={playlist.imageUrl} alt={playlist.displayName} width={40} height={40} className="h-10 w-10 rounded-lg object-cover sb-ring" />
                  ) : (
                    <div className="h-10 w-10 rounded-lg bg-white/10 sb-ring" />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <StatusIcon playlist={playlist} />
                      {playlist.isFavorite ? <Heart className="h-3.5 w-3.5 fill-current text-red-500" /> : null}
                      {(collectionsByPlaylist.get(playlist.spotifyPlaylistId) ?? []).map((collection) => (
                        <span key={collection.id} title={`In ${collection.name}`} className="inline-flex shrink-0 items-center">
                          <ColorDot color={collection.color ?? "var(--sb-muted)"} className="h-2 w-2" />
                        </span>
                      ))}
                      {recentAlert ? (
                        <button
                          type="button"
                          data-row-action
                          title={`Latest alert ${recentAlert.run_date}: +${formatInt(recentAlert.absolute_jump)} followers`}
                          onClick={() => setTableMode("alerts")}
                          className="sb-ring inline-flex h-5 items-center gap-1 rounded bg-amber-500/15 px-1.5 text-[10px] font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-200"
                        >
                          <BellRing className="h-3 w-3" />
                          +{formatInt(recentAlert.absolute_jump)}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setSelectedPlaylistId(playlist.spotifyPlaylistId)}
                        className="truncate text-left font-medium hover:underline"
                      >
                        {playlist.displayName}
                      </button>
                      {scopedStatus ? (
                        <span
                          className="shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none"
                          style={{
                            color: scopedStatus?.status === "live" ? "var(--sb-positive)" : "var(--sb-muted)",
                            borderColor: "currentColor",
                            background: "var(--sb-surface)",
                          }}
                        >
                          {scopedStatus?.status === "live" ? "Live" : "Stopped"}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex min-w-0 items-center gap-1 truncate text-[11px]" style={{ color: "var(--sb-muted)" }}>
                      <OwnerIdentity
                        name={playlist.ownerName}
                        spotifyId={playlist.ownerSpotifyId}
                        fallbackId={playlist.spotifyPlaylistId}
                        onSelect={setSelectedOwnerId}
                      />
                    </div>
                    {statusFilter === "stopped" && scopedStatus?.changedAt ? (
                      <div className="truncate text-[11px]" style={{ color: "var(--sb-muted)" }}>
                        Stopped since {formatStatusDate(scopedStatus.changedAt)}
                      </div>
                    ) : null}
                  </div>
                </div>
              </TableCell>
              <TableCell numeric>{formatInt(playlist.latestFollowerCount)}</TableCell>
              <TableCell numeric><TrendValue value={playlist.delta1d} /></TableCell>
              <TableCell numeric><TrendValue value={playlist.delta7d} followers={playlist.latestFollowerCount} showPercent /></TableCell>
              <TableCell numeric><TrendValue value={playlist.delta30d} followers={playlist.latestFollowerCount} showPercent /></TableCell>
              <TableCell align="center">
                <FollowerSparkline history={playlist.history} />
              </TableCell>
              <TableCell align="right">
                <div className="flex justify-end gap-1">
                  <button
                    title="Copy Spotify URL"
                    disabled={busyKey !== null}
                    data-row-action
                    onClick={() => copyPlaylistUrl(playlist)}
                    className="sb-ring grid h-8 w-8 place-items-center rounded-lg hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                  <a
                    title="Open in Spotify"
                    href={playlist.spotifyUrl ?? `https://open.spotify.com/playlist/${playlist.spotifyPlaylistId}`}
                    target="_blank"
                    rel="noreferrer"
                    data-row-action
                    className="sb-ring grid h-8 w-8 place-items-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                  <div className="mx-1 h-8 w-px" style={{ background: "var(--sb-border)" }} />
                  <button
                    title={collections.length > 0 ? "Collections" : "Create a collection first"}
                    disabled={busyKey !== null}
                    data-row-action
                    onClick={() =>
                      collections.length > 0
                        ? setMembershipTarget({ ids: [playlist.spotifyPlaylistId], title: playlist.displayName })
                        : setCollectionsManagerOpen(true)
                    }
                    className="sb-ring relative grid h-8 w-8 place-items-center rounded-lg hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
                  >
                    <FolderPlus className="h-4 w-4" />
                    {(collectionsByPlaylist.get(playlist.spotifyPlaylistId) ?? []).length > 0 ? (
                      <span className="absolute -right-0.5 -top-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-black px-0.5 font-mono text-[9px] text-white dark:bg-white dark:text-black">
                        {(collectionsByPlaylist.get(playlist.spotifyPlaylistId) ?? []).length}
                      </span>
                    ) : null}
                  </button>
                  <button
                    title={playlistAlertRules(playlist.spotifyPlaylistId).some((rule) => rule.isActive) ? "Edit playlist alerts" : "Add playlist alert"}
                    disabled={busyKey !== null}
                    data-row-action
                    onClick={() => openAlertEditor(playlist.spotifyPlaylistId, playlistAlertRules(playlist.spotifyPlaylistId)[0])}
                    className="sb-ring grid h-8 w-8 place-items-center rounded-lg hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
                  >
                    {playlistAlertRules(playlist.spotifyPlaylistId).some((rule) => rule.isActive) ? (
                      <BellRing className="h-4 w-4 text-amber-500" />
                    ) : (
                      <Bell className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    title={playlist.isFavorite ? "Remove favorite" : "Favorite"}
                    disabled={busyKey !== null}
                    data-row-action
                    onClick={() => patchPlaylist(playlist.spotifyPlaylistId, { action: "favorite", is_favorite: !playlist.isFavorite })}
                    className="sb-ring grid h-8 w-8 place-items-center rounded-lg hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
                  >
                    <Heart className={["h-4 w-4", playlist.isFavorite ? "fill-current text-red-500" : ""].join(" ")} />
                  </button>
                  {isAdmin ? (
                    <button
                      title={playlist.watchStatus === "archived" ? "Unarchive" : "Archive"}
                      disabled={busyKey !== null}
                      data-row-action
                      onClick={() => {
                        if (playlist.watchStatus === "archived") {
                          patchPlaylist(playlist.spotifyPlaylistId, { action: "unarchive" });
                        } else {
                          setArchiveCandidateId(playlist.spotifyPlaylistId);
                        }
                      }}
                      className="sb-ring grid h-8 w-8 place-items-center rounded-lg hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
                    >
                      {playlist.watchStatus === "archived" ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                    </button>
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
              );
            })()
          ))
        )}
      </GlassTable>
      )}

      <Modal
        open={Boolean(selectedPlaylist)}
        onClose={() => setSelectedPlaylistId(null)}
        title={
          selectedPlaylist ? (
            <span className="flex min-w-0 items-center gap-3">
              {selectedPlaylist.imageUrl ? (
                <PreviewableArtwork
                  src={selectedPlaylist.imageUrl}
                  alt={selectedPlaylist.displayName}
                  width={40}
                  height={40}
                  className="h-10 w-10 rounded-lg object-cover sb-ring"
                />
              ) : (
                <div className="h-10 w-10 shrink-0 rounded-lg bg-white/10 sb-ring" aria-hidden />
              )}
              <span className="flex min-w-0 items-center gap-2">
                <StatusIcon playlist={selectedPlaylist} />
                <span className="truncate">{selectedPlaylist.displayName}</span>
              </span>
            </span>
          ) : (
            "Playlist"
          )
        }
        subtitle={
          selectedPlaylist ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{selectedPlaylist.ownerName ?? "Unknown owner"}</span>
              <span className="opacity-40">-</span>
              <span>
                Snapshot {selectedPlaylist.latestSnapshotDate ? formatTooltipDateDaily(selectedPlaylist.latestSnapshotDate) : "not available"}
              </span>
              <span className="opacity-40">-</span>
              <span>Last checked {formatCheckedAt(selectedPlaylist.latestCheckedAt)}</span>
            </span>
          ) : undefined
        }
        maxWidthClassName="max-w-4xl"
        headerActions={
          selectedPlaylist ? (
            <>
              <button
                type="button"
                title="Notification settings"
                onClick={() => openAlertEditor(selectedPlaylist.spotifyPlaylistId, playlistAlertRules(selectedPlaylist.spotifyPlaylistId)[0])}
                className="sb-ring inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/60 px-2.5 text-xs font-medium hover:bg-white/80 dark:bg-white/10 dark:hover:bg-white/15"
                style={{ color: "var(--sb-text)" }}
              >
                {playlistAlertRules(selectedPlaylist.spotifyPlaylistId).some((rule) => rule.isActive) ? (
                  <BellRing className="h-3.5 w-3.5 text-amber-500" />
                ) : (
                  <Bell className="h-3.5 w-3.5" />
                )}
                Alerts
              </button>
              <button
                type="button"
                title="Copy Spotify URL"
                onClick={() => copyPlaylistUrl(selectedPlaylist)}
                className="sb-ring grid h-8 w-8 place-items-center rounded-lg bg-white/60 hover:bg-white/80 dark:bg-white/10 dark:hover:bg-white/15"
                style={{ color: "var(--sb-text)" }}
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <a
                href={selectedPlaylist.spotifyUrl ?? `https://open.spotify.com/playlist/${selectedPlaylist.spotifyPlaylistId}`}
                target="_blank"
                rel="noreferrer"
                className="sb-ring inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/60 px-2.5 text-xs font-medium hover:bg-white/80 dark:bg-white/10 dark:hover:bg-white/15"
                style={{ color: "var(--sb-text)" }}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Spotify
              </a>
            </>
          ) : null
        }
      >
        {selectedPlaylist ? (
          <div className="space-y-4">
            <div className="grid grid-cols-4 gap-1.5 sm:gap-3">
              <MetricTile label="Followers" value={formatInt(selectedPlaylist.latestFollowerCount)} />
              <MetricTile label="1d" value={fmtDelta(selectedPlaylist.delta1d)} />
              <MetricTile label="7d" value={fmtDelta(selectedPlaylist.delta7d)} />
              <MetricTile label="30d" value={fmtDelta(selectedPlaylist.delta30d)} />
            </div>

            <div
              className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
              style={{ borderColor: "var(--sb-border)", background: "var(--sb-surface)" }}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  {playlistAlertRules(selectedPlaylist.spotifyPlaylistId).some((rule) => rule.isActive) ? (
                    <BellRing className="h-4 w-4 text-amber-500" />
                  ) : (
                    <Bell className="h-4 w-4 opacity-70" />
                  )}
                  <span>Notifications</span>
                </div>
                <div className="mt-1 text-xs" style={{ color: "var(--sb-muted)" }}>
                  {playlistAlertRules(selectedPlaylist.spotifyPlaylistId).length > 0
                    ? playlistAlertRules(selectedPlaylist.spotifyPlaylistId)
                        .map((rule) => `${rule.isActive ? "On" : "Off"}: ${rule.minAbsoluteJump ? `+${formatInt(rule.minAbsoluteJump)} followers` : ""}${rule.minAbsoluteJump && rule.minPercentJump ? " and " : ""}${rule.minPercentJump ? `+${rule.minPercentJump}%` : ""}`)
                        .join(" / ")
                    : "No playlist-specific alert yet."}
                </div>
              </div>
              <button
                type="button"
                onClick={() => openAlertEditor(selectedPlaylist.spotifyPlaylistId, playlistAlertRules(selectedPlaylist.spotifyPlaylistId)[0])}
                className="sb-ring inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg bg-black px-3 text-sm font-semibold text-white hover:bg-black/80 dark:bg-white dark:text-black dark:hover:bg-white/85"
              >
                <Bell className="h-4 w-4" />
                {playlistAlertRules(selectedPlaylist.spotifyPlaylistId).length > 0 ? "Adjust alert" : "Add alert"}
              </button>
            </div>

            <PlaylistFollowerChart
              key={selectedPlaylist.spotifyPlaylistId}
              history={selectedPlaylist.history}
            />
          </div>
        ) : null}
      </Modal>

      <Modal
        open={alertEditor.open}
        onClose={() => setAlertEditor(emptyAlertEditor)}
        title={alertEditor.playlistId ? "Playlist notifications" : "Notification alerts"}
        subtitle={
          alertEditor.playlistId
            ? playlists.find((row) => row.spotifyPlaylistId === alertEditor.playlistId)?.displayName
            : "Follower spike rules for Playlist Watch"
        }
        maxWidthClassName="max-w-3xl"
        headerActions={
          <button
            type="button"
            disabled={busyKey === "alert-save"}
            onClick={() => saveAlertRule()}
            className="sb-ring inline-flex h-8 items-center gap-1.5 rounded-lg bg-black px-3 text-xs font-semibold text-white hover:bg-black/80 disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-white/85"
          >
            {busyKey === "alert-save" ? "Saving..." : "Save alert"}
          </button>
        }
      >
        <div className="space-y-4">
          <form onSubmit={saveAlertRule} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_170px]">
              <label className="block">
                <span className="mb-1 block text-xs font-medium" style={{ color: "var(--sb-muted)" }}>
                  Email recipient
                </span>
                <span className="sb-ring flex h-10 items-center gap-2 rounded-lg bg-white/60 px-3 dark:bg-white/10">
                  <Mail className="h-4 w-4 opacity-60" aria-hidden />
                  <input
                    type="email"
                    value={alertEditor.recipientEmail}
                    onChange={(event) => setAlertEditor((state) => ({ ...state, recipientEmail: event.target.value }))}
                    placeholder="you@example.com"
                    className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-black/35 dark:placeholder:text-white/35"
                    style={{ color: "var(--sb-text)" }}
                  />
                </span>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium" style={{ color: "var(--sb-muted)" }}>
                  Status
                </span>
                <button
                  type="button"
                  onClick={() => setAlertEditor((state) => ({ ...state, isActive: !state.isActive }))}
                  className="sb-ring flex h-10 w-full items-center justify-between rounded-lg bg-white/60 px-3 text-sm font-semibold dark:bg-white/10"
                >
                  <span>{alertEditor.isActive ? "On" : "Off"}</span>
                  {alertEditor.isActive ? <BellRing className="h-4 w-4 text-amber-500" /> : <Bell className="h-4 w-4 opacity-60" />}
                </button>
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block text-xs font-medium" style={{ color: "var(--sb-muted)" }}>
                Rule name
              </span>
              <input
                value={alertEditor.ruleName}
                onChange={(event) => setAlertEditor((state) => ({ ...state, ruleName: event.target.value }))}
                className="sb-native-select sb-ring h-10 w-full rounded-lg bg-white/60 px-3 text-sm outline-none dark:bg-white/10"
                style={{ color: "var(--sb-text)" }}
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium" style={{ color: "var(--sb-muted)" }}>
                  Follower jump
                </span>
                <input
                  type="number"
                  min="1"
                  value={alertEditor.minAbsoluteJump}
                  onChange={(event) => setAlertEditor((state) => ({ ...state, minAbsoluteJump: event.target.value }))}
                  className="sb-ring h-10 w-full rounded-lg bg-white/60 px-3 font-mono text-sm outline-none dark:bg-white/10"
                  style={{ color: "var(--sb-text)" }}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium" style={{ color: "var(--sb-muted)" }}>
                  Percent jump
                </span>
                <input
                  type="number"
                  min="1"
                  step="0.1"
                  value={alertEditor.minPercentJump}
                  onChange={(event) => setAlertEditor((state) => ({ ...state, minPercentJump: event.target.value }))}
                  className="sb-ring h-10 w-full rounded-lg bg-white/60 px-3 font-mono text-sm outline-none dark:bg-white/10"
                  style={{ color: "var(--sb-text)" }}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium" style={{ color: "var(--sb-muted)" }}>
                  Average window
                </span>
                <select
                  value={alertEditor.comparisonWindowDays}
                  onChange={(event) => setAlertEditor((state) => ({ ...state, comparisonWindowDays: event.target.value }))}
                  className="sb-native-select sb-ring h-10 w-full rounded-lg bg-white/60 px-3 text-sm outline-none dark:bg-white/10"
                  style={{ color: "var(--sb-text)" }}
                >
                  <option value="1">Yesterday</option>
                  <option value="3">3-day average</option>
                  <option value="7">7-day average</option>
                  <option value="14">14-day average</option>
                  <option value="30">30-day average</option>
                </select>
              </label>
            </div>

            {alertEditor.playlistId ? (
              <ChipGroup segmented aria-label="Alert scope">
                <Chip segmented selected={alertEditor.scope === "playlist"} onClick={() => setAlertEditor((state) => ({ ...state, scope: "playlist" }))}>
                  {alertEditor.playlistIds.length > 1 ? `${alertEditor.playlistIds.length} playlists` : "This playlist"}
                </Chip>
                <Chip segmented selected={alertEditor.scope === "all"} onClick={() => setAlertEditor((state) => ({ ...state, scope: "all" }))}>
                  All active playlists
                </Chip>
              </ChipGroup>
            ) : null}

            {alertEditor.playlistId ? (
              <div className="rounded-lg border p-3" style={{ borderColor: "var(--sb-border)", background: "var(--sb-surface)" }}>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <BellRing className="h-4 w-4 text-amber-500" />
                  <span>Recent trigger preview</span>
                </div>
                <div className="mt-1 text-xs leading-5" style={{ color: "var(--sb-muted)" }}>
                  {alertPreview?.needsMoreHistory ? (
                    "This playlist does not have enough history for the selected average window yet."
                  ) : alertPreview ? (
                    alertPreview.triggerCount > 0 ? (
                      <>
                        This rule would have triggered {alertPreview.triggerCount} time{alertPreview.triggerCount === 1 ? "" : "s"} across {alertPreview.checkedDays} checked day{alertPreview.checkedDays === 1 ? "" : "s"}.
                        {alertPreview.latestTrigger ? (
                          <span className="block">
                            Latest: {formatTooltipDateDaily(alertPreview.latestTrigger.date)} at +{formatInt(alertPreview.latestTrigger.absoluteJump)} followers
                            {alertPreview.latestTrigger.percentJump !== null ? ` (${alertPreview.latestTrigger.percentJump.toFixed(1)}%).` : "."}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      `This rule would not have triggered across ${alertPreview.checkedDays} checked day${alertPreview.checkedDays === 1 ? "" : "s"}.`
                    )
                  ) : (
                    "Add at least one threshold to preview recent matches."
                  )}
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={busyKey === "alert-test" || !alertEditor.recipientEmail.trim()}
                onClick={sendTestAlertEmail}
                className="sb-ring inline-flex h-9 items-center gap-2 rounded-lg bg-white/60 px-3 text-sm font-semibold hover:bg-white/80 disabled:opacity-40 dark:bg-white/10 dark:hover:bg-white/15"
                style={{ color: "var(--sb-text)" }}
              >
                <Mail className="h-4 w-4" />
                {busyKey === "alert-test" ? "Sending..." : "Send test"}
              </button>
              <button
                type="submit"
                disabled={busyKey === "alert-save"}
                className="sb-ring inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-semibold transition hover:opacity-90 disabled:opacity-40"
                style={{ background: "var(--sb-accent)", color: "var(--sb-accent-text,#000)" }}
              >
                <Bell className="h-4 w-4" />
                {busyKey === "alert-save" ? "Saving..." : "Save alert"}
              </button>
            </div>
          </form>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-lg border p-3" style={{ borderColor: "var(--sb-border)", background: "var(--sb-surface)" }}>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--sb-muted)" }}>
                Existing rules
              </div>
              {alertsLoading ? (
                <p className="text-sm" style={{ color: "var(--sb-muted)" }}>Loading alert rules...</p>
              ) : alertRules.length === 0 ? (
                <p className="text-sm" style={{ color: "var(--sb-muted)" }}>No alert rules yet.</p>
              ) : (
                <div className="space-y-2">
                  {alertRules.map((rule) => (
                    <div key={rule.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/50 px-2 py-2 text-sm dark:bg-white/5">
                      <button
                        type="button"
                        onClick={() => openAlertEditor(rule.playlistIds[0] ?? null, rule)}
                        className="min-w-0 text-left"
                      >
                        <span className="block truncate font-medium">{rule.ruleName}</span>
                        <span className="block truncate text-[11px]" style={{ color: "var(--sb-muted)" }}>
                          {rule.playlistIds.length ? `${rule.playlistIds.length} playlist${rule.playlistIds.length === 1 ? "" : "s"}` : "All active playlists"} to {rule.recipientEmail}
                        </span>
                      </button>
                      <button
                        type="button"
                        title="Delete alert"
                        disabled={busyKey === `alert-delete-${rule.id}`}
                        onClick={() => deleteAlertRule(rule.id)}
                        className="sb-ring grid h-8 w-8 shrink-0 place-items-center rounded-lg text-red-600 hover:bg-red-500/10 disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border p-3" style={{ borderColor: "var(--sb-border)", background: "var(--sb-surface)" }}>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--sb-muted)" }}>
                Recent notifications
              </div>
              {alertEvents.length === 0 ? (
                <p className="text-sm" style={{ color: "var(--sb-muted)" }}>No notifications sent yet.</p>
              ) : (
                <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                  {alertEvents.map((event) => (
                    <div key={event.id} className="rounded-lg bg-white/50 px-2 py-2 text-xs dark:bg-white/5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono">{formatDisplayDate(event.run_date)}</span>
                        <span className={event.status === "sent" ? "text-emerald-600 dark:text-emerald-300" : "text-red-600 dark:text-red-300"}>
                          {event.status}
                        </span>
                      </div>
                      <div className="mt-1 truncate" style={{ color: "var(--sb-muted)" }}>
                        {event.spotify_playlist_id ?? "playlist"}: +{formatInt(event.absolute_jump)} followers
                        {event.percent_jump !== null ? ` (${Number(event.percent_jump).toFixed(1)}%)` : ""}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(selectedOwnerId)}
        onClose={() => setSelectedOwnerId(null)}
        title={
          <span className="flex min-w-0 items-center gap-3">
            {ownerProfile?.imageUrl ? (
              <PreviewableArtwork
                src={ownerProfile.imageUrl}
                alt={ownerProfile.displayName ?? "Owner"}
                width={44}
                height={44}
                className="h-11 w-11 shrink-0 rounded-full object-cover sb-ring"
              />
            ) : (
              <div
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full sb-ring"
                style={{ background: "var(--sb-surface)" }}
                aria-hidden
              >
                <User className="h-5 w-5 opacity-50" />
              </div>
            )}
            <span className="min-w-0">
              <span className="block truncate font-display text-base font-semibold tracking-tight">
                {ownerProfile?.displayName ?? selectedOwnerName ?? "Playlist owner"}
              </span>
              {selectedOwnerId && !ownerNameMatchesId(ownerProfile?.displayName ?? selectedOwnerName, selectedOwnerId) ? (
                <span className="block truncate text-xs font-normal" style={{ color: "var(--sb-muted)" }}>
                  {selectedOwnerId}
                </span>
              ) : null}
            </span>
          </span>
        }
        maxWidthClassName="max-w-3xl"
        headerActions={
          selectedOwnerId && spotifyUserUrl(selectedOwnerId) ? (
            <a
              href={spotifyUserUrl(selectedOwnerId) ?? undefined}
              target="_blank"
              rel="noreferrer"
              className="sb-ring inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/60 px-2.5 text-xs font-medium hover:bg-white/80 dark:bg-white/10 dark:hover:bg-white/15"
              style={{ color: "var(--sb-text)" }}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Spotify profile
            </a>
          ) : null
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <MetricTile label="Tracked" value={formatInt(selectedOwnerStats.tracked)} />
            <MetricTile label="Followers" value={formatInt(selectedOwnerStats.totalFollowers)} />
            <MetricTile label="Favorites" value={formatInt(selectedOwnerStats.favorites)} />
            <MetricTile label="Top playlist" value={selectedOwnerStats.topPlaylist ? formatInt(selectedOwnerStats.topPlaylist.latestFollowerCount) : "-"} />
          </div>

          <ChipGroup segmented aria-label="Owner playlist views">
            <Chip segmented selected={ownerModalTab === "tracked"} onClick={() => setOwnerModalTab("tracked")}>
              Tracked <span className="font-mono opacity-70">{formatInt(selectedOwnerStats.tracked)}</span>
            </Chip>
            <Chip segmented selected={ownerModalTab === "spotify"} onClick={() => setOwnerModalTab("spotify")}>
              On Spotify
            </Chip>
          </ChipGroup>

          {ownerModalTab === "tracked" ? (
            selectedOwnerPlaylists.length === 0 ? (
              <p className="text-sm" style={{ color: "var(--sb-muted)" }}>
                No tracked playlists for this owner yet.
              </p>
            ) : (
              selectedOwnerPlaylists.map((playlist) => (
                <button
                  key={playlist.spotifyPlaylistId}
                  type="button"
                  onClick={() => {
                    setSelectedOwnerId(null);
                    setSelectedPlaylistId(playlist.spotifyPlaylistId);
                  }}
                  className="sb-ring flex min-h-14 w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left hover:bg-black/5 dark:hover:bg-white/10"
                  style={{ borderColor: "var(--sb-border)" }}
                >
                  <span className="min-w-0 flex items-center gap-2.5">
                    {playlist.imageUrl ? (
                      <PreviewableArtwork
                        src={playlist.imageUrl}
                        alt={playlist.displayName}
                        width={40}
                        height={40}
                        interactive="inline"
                        className="h-10 w-10 shrink-0 rounded object-cover sb-ring"
                      />
                    ) : (
                      <div className="h-10 w-10 shrink-0 rounded bg-white/10 sb-ring" aria-hidden />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{playlist.displayName}</span>
                      <span className="block truncate text-[11px]" style={{ color: "var(--sb-muted)" }}>
                        {playlist.spotifyPlaylistId}
                      </span>
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-sm">{formatInt(playlist.latestFollowerCount)}</span>
                </button>
              ))
            )
          ) : ownerSpotifyLoading ? (
            <p className="text-sm" style={{ color: "var(--sb-muted)" }}>
              Loading playlists from Spotify...
            </p>
          ) : ownerSpotifyError ? (
            <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-200">
              {ownerSpotifyError}
            </div>
          ) : ownerSpotifyPlaylists && ownerSpotifyPlaylists.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--sb-muted)" }}>
              No public playlists found for this user on Spotify.
            </p>
          ) : (
            <>
              {ownerSpotifyTruncated ? (
                <p className="text-xs" style={{ color: "var(--sb-muted)" }}>
                  Showing the first playlists returned by Spotify. Open their profile for the full list.
                </p>
              ) : null}
              <div className="max-h-[min(52vh,420px)] space-y-2 overflow-y-auto pr-1">
                {ownerSpotifyPlaylists?.map((playlist) => {
                  const isActive = playlist.watchStatus === "active";
                  const isArchived = playlist.watchStatus === "archived";
                  const adding = busyKey === `add-${playlist.spotifyPlaylistId}`;
                  return (
                    <div
                      key={playlist.spotifyPlaylistId}
                      className="sb-ring flex min-h-14 items-center justify-between gap-3 rounded-lg border px-3 py-2"
                      style={{ borderColor: "var(--sb-border)" }}
                    >
                      <span className="min-w-0 flex items-center gap-2.5">
                        {playlist.imageUrl ? (
                          <PreviewableArtwork
                            src={playlist.imageUrl}
                            alt={playlist.displayName}
                            width={40}
                            height={40}
                            interactive="inline"
                            className="h-10 w-10 shrink-0 rounded object-cover sb-ring"
                          />
                        ) : (
                          <div className="h-10 w-10 shrink-0 rounded bg-white/10 sb-ring" aria-hidden />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{playlist.displayName}</span>
                          <span className="block truncate font-mono text-[11px]" style={{ color: "var(--sb-muted)" }}>
                            {playlist.followerCount !== null
                              ? `${formatInt(playlist.followerCount)} followers`
                              : "Followers unavailable"}
                          </span>
                        </span>
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        {isActive ? (
                          <span className="text-[11px] font-medium" style={{ color: "var(--sb-muted)" }}>
                            Tracking
                          </span>
                        ) : isArchived ? (
                          <span className="text-[11px] font-medium text-orange-600 dark:text-orange-300">Archived</span>
                        ) : isAdmin ? (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => addPlaylistFromOwnerTab(playlist.spotifyPlaylistId)}
                            className="sb-ring inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-40"
                            style={{
                              background: "var(--sb-accent)",
                              color: "var(--sb-accent-text,#000)",
                            }}
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden />
                            {adding ? "Adding..." : "Track"}
                          </button>
                        ) : null}
                        {isActive ? (
                          <button
                            type="button"
                            title="Open playlist details"
                            onClick={() => {
                              setSelectedOwnerId(null);
                              setSelectedPlaylistId(playlist.spotifyPlaylistId);
                            }}
                            className="sb-ring rounded-lg px-2 py-1.5 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            View
                          </button>
                        ) : playlist.spotifyUrl ? (
                          <a
                            href={playlist.spotifyUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="Open in Spotify"
                            aria-label="Open in Spotify"
                            className="sb-ring grid h-8 w-8 place-items-center rounded-lg bg-white/60 hover:bg-white/80 dark:bg-white/10 dark:hover:bg-white/15"
                            style={{ color: "var(--sb-text)" }}
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                          </a>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(archiveCandidate)}
        onClose={() => setArchiveCandidateId(null)}
        title="Archive playlist?"
        subtitle={archiveCandidate?.displayName}
        maxWidthClassName="max-w-lg"
      >
        <div className="space-y-4">
          <p className="text-sm leading-6" style={{ color: "var(--sb-muted)" }}>
            This playlist will be hidden from the active watchlist and will not be tracked by the daily follower job until it is unarchived. Existing follower history will stay saved.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setArchiveCandidateId(null)}
              className="sb-ring rounded-lg px-3 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!archiveCandidate || busyKey !== null}
              onClick={async () => {
                if (!archiveCandidate) return;
                await patchPlaylist(archiveCandidate.spotifyPlaylistId, { action: "archive" });
                setArchiveCandidateId(null);
              }}
              className="sb-ring rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-40"
            >
              Archive
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
