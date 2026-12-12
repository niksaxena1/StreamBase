export type GraphNode = {
  id: string;
  name: string;
  track_count: number;
  image_url: string | null;
  co_artists_any_track?: number;
  co_artists_primary_tracks?: number;
  daily_streams?: number | null;
};

export type SharedTrack = {
  isrc: string;
  name: string | null;
  album_image_url?: string | null;
  release_date?: string | null;
  first_seen?: string | null;
  daily_streams?: number | null;
};

export type GraphEdge = {
  source: string;
  target: string;
  weight: number;
  appearance_day?: number | null;
  shared_tracks: SharedTrack[];
  daily_streams?: number | null;
};

export type CollaborationGraph = {
  nodes: GraphNode[];
  edges: GraphEdge[];
};

export type NetworkPlaylistOption = {
  playlist_key: string;
  display_name: string;
  spotify_playlist_image_url: string | null;
};
