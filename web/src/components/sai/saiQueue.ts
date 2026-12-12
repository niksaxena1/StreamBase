export function canDrainSaiQueue(state: { streaming: boolean; open: boolean; conversationId: string | null; queueLength: number }): boolean {
  return !state.streaming && state.open && Boolean(state.conversationId) && state.queueLength > 0;
}

export function shouldClearConversation(options: { clear?: boolean }): boolean {
  return options.clear !== false;
}
