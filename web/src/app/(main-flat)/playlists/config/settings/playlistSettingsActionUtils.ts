export function throwOnPlaylistReorderError(error: { message: string } | null): void {
  if (error) throw new Error(`Failed to update playlist order: ${error.message}`);
}
