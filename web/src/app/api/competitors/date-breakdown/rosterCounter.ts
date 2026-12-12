export function rosterCounterKey(date: string, isrc: string): string {
  return `${date}:${isrc}`;
}

export function rosterCounterAtDate(
  counters: ReadonlyMap<string, number>,
  date: string,
  isrc: string,
): number {
  return counters.get(rosterCounterKey(date, isrc)) ?? 0;
}
