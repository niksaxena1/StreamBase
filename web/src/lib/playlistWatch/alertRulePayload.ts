import { parseSpotifyPlaylistId } from "@/lib/playlistWatch/spotifyPlaylistId";

export type AlertRuleEditorValues = {
  editingRuleId: number | null;
  playlistId: string | null;
  playlistIds: string[];
  scope: "all" | "playlist";
  minAbsoluteJump: string;
  minPercentJump: string;
};

function parseThreshold(value: string): number | null {
  return value.trim() ? Number(value) : null;
}

export function buildAlertRuleSaveValues(editor: AlertRuleEditorValues) {
  const playlistIds = editor.scope === "all"
    ? []
    : editor.editingRuleId
      ? [...editor.playlistIds]
      : editor.playlistId ? [editor.playlistId] : [];
  return {
    playlistIds,
    minAbsoluteJump: parseThreshold(editor.minAbsoluteJump),
    minPercentJump: parseThreshold(editor.minPercentJump),
  };
}
export function parseAlertPlaylistIds(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const ids = value.map((item) => parseSpotifyPlaylistId(String(item ?? "")));
  if (ids.some((id) => !id)) return null;
  return [...new Set(ids as string[])];
}
