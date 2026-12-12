export function warningSectionErrorMessage(error: string | null, hasPayload: boolean): string | null {
  if (error) return error;
  if (!hasPayload) return "Warning data is unavailable.";
  return null;
}
