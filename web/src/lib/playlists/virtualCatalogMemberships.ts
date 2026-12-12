export type MembershipRow = { playlist_key: string; isrc: string };

export function expandVirtualCatalogKeys(keys: string[]): { physicalKeys: string[]; includeVirtual: boolean } {
  const includeVirtual = keys.includes("all_catalog");
  return {
    physicalKeys: Array.from(new Set([
      ...keys.filter((key) => key !== "all_catalog"),
      ...(includeVirtual ? ["releases", "ext"] : []),
    ])),
    includeVirtual,
  };
}

export function addVirtualCatalogRows(rows: MembershipRow[], includeVirtual: boolean): MembershipRow[] {
  if (!includeVirtual) return rows;
  return rows.flatMap((row) => [
    row,
    ...(row.playlist_key === "releases" || row.playlist_key === "ext"
      ? [{ ...row, playlist_key: "all_catalog" }]
      : []),
  ]);
}

export function addVirtualCatalogKey(keys: Set<string>, playlistKey: string): void {
  keys.add(playlistKey);
  if (playlistKey === "releases" || playlistKey === "ext") keys.add("all_catalog");
}
