export type SpotifyPlaylistInput =
  | { kind: "empty" }
  | { kind: "valid"; id: string }
  | { kind: "invalid" };

export function parseSpotifyPlaylistInput(input: string): SpotifyPlaylistInput {
  const raw = input.trim();
  if (!raw) return { kind: "empty" };

  if (/^[A-Za-z0-9]{22}$/.test(raw)) return { kind: "valid", id: raw };

  const uriMatch = raw.match(/^spotify:playlist:([A-Za-z0-9]{22})$/);
  if (uriMatch) return { kind: "valid", id: uriMatch[1] };

  const urlMatch = raw.match(/^(?:https?:\/\/)?open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/([A-Za-z0-9]{22})\/?(?:[?#].*)?$/);
  return urlMatch ? { kind: "valid", id: urlMatch[1] } : { kind: "invalid" };
}

export function shouldSaveSpotifyPlaylistInput(input: string, savedId: string, onBlur = false): boolean {
  const parsed = parseSpotifyPlaylistInput(input);
  if (parsed.kind === "invalid") return false;
  if (parsed.kind === "empty") return onBlur && savedId !== "";
  return parsed.id !== savedId;
}

export type PlaylistSortRow = { display_name: string; display_order: number | null };

export function comparePlaylistSort(
  a: PlaylistSortRow,
  b: PlaylistSortRow,
  sortBy: "manual" | "name",
  ascending: boolean,
): number {
  let comparison: number;
  if (sortBy === "manual") {
    const orderA = a.display_order;
    const orderB = b.display_order;
    comparison = orderA !== null && orderB !== null
      ? orderA - orderB
      : orderA !== null ? -1 : orderB !== null ? 1 : a.display_name.localeCompare(b.display_name);
  } else {
    comparison = a.display_name.localeCompare(b.display_name);
  }
  return ascending ? comparison : -comparison;
}
