export type CompetitorSpikeMembership = { valid_from: string; valid_to: string | null };

export function filterCompetitorSpikeHistory<T extends { date?: unknown }>(rows: T[], memberships: CompetitorSpikeMembership[]) {
  return rows.filter((row) => {
    const date = String(row.date ?? "").slice(0, 10);
    return memberships.some((membership) => membership.valid_from <= date && (!membership.valid_to || membership.valid_to >= date));
  });
}
