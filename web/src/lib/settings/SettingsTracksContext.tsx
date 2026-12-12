"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { fetchApiJson } from "@/lib/api";

export type SettingsTrack = {
  isrc: string;
  name: string | null;
  spotify_album_image_url: string | null;
  spotify_artist_names: string[] | null;
  spotify_artist_ids?: string[] | null;
};
type TrackState = { all: SettingsTrack[]; unenriched: SettingsTrack[]; loading: boolean; error: string | null };
const Context = createContext<TrackState>({ all: [], unenriched: [], loading: true, error: null });

export function SettingsTracksProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TrackState>({ all: [], unenriched: [], loading: true, error: null });
  useEffect(() => {
    let alive = true;
    fetchApiJson<{ allTracks: SettingsTrack[] }>("/api/admin/settings/tracks")
      .then((data) => { if (alive) setState({ all: data.allTracks, unenriched: data.allTracks.filter((track) => track.spotify_artist_ids == null), loading: false, error: null }); })
      .catch((error) => { if (alive) setState({ all: [], unenriched: [], loading: false, error: error instanceof Error ? error.message : "Could not load tracks." }); });
    return () => { alive = false; };
  }, []);
  return <Context.Provider value={state}>{children}</Context.Provider>;
}

export function useSettingsTracks() { return useContext(Context); }

export function SettingsTrackStatus() {
  const { loading, error } = useSettingsTracks();
  if (loading) return <p className="mb-3 text-xs opacity-60" role="status">Loading track pickers…</p>;
  if (error) return <p className="mb-3 text-xs" style={{ color: "var(--sb-error)" }} role="alert">Could not load tracks for pickers: {error}</p>;
  return null;
}
