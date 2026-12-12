export class FilterRequestTracker {
  private latestId = 0;

  begin(): number {
    this.latestId += 1;
    return this.latestId;
  }

  invalidate(): void {
    this.latestId += 1;
  }

  isCurrent(requestId: number): boolean {
    return requestId === this.latestId;
  }
}

export function shouldRenderFilterResults(hasApplied: boolean, isLoading: boolean, error: string | null): boolean {
  return hasApplied || isLoading || error !== null;
}
