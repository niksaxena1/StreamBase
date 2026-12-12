export type IntelReadError = { message: string } | null;

export function firstIntelReadError(results: Array<{ error: IntelReadError }>): IntelReadError {
  return results.find((result) => result.error)?.error ?? null;
}
