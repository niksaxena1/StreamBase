export async function applyBulkUpdates<T extends { spotifyPlaylistId: string }>(
  rows: readonly T[],
  update: (row: T) => Promise<boolean>,
): Promise<string[]> {
  const failed: string[] = [];
  for (const row of rows) if (!(await update(row))) failed.push(row.spotifyPlaylistId);
  return failed;
}
