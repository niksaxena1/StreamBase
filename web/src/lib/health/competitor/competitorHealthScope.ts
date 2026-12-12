import { ALL_COMPETITORS_KEY } from "@/lib/competitorContext";

/** Resolve the label before constructing any cached Health query key. */
export function resolveCompetitorHealthLabel(
  requested: string | null | undefined,
  saved: string | null | undefined,
): string {
  return requested?.trim() || saved?.trim() || ALL_COMPETITORS_KEY;
}
