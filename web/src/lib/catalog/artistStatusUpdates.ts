export type ArtistStatusRow = { id: string; inHouse: boolean };

export function restoreArtistStatusIfCurrent<T extends ArtistStatusRow>(
  rows: T[],
  artistId: string,
  previousInHouse: boolean,
  ownsCurrentEdit: boolean,
): T[] {
  return ownsCurrentEdit ? rows.map((row) => row.id === artistId ? { ...row, inHouse: previousInHouse } : row) : rows;
}
