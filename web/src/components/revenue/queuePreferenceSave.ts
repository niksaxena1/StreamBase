export type PreferenceSaveQueue = { current: Promise<void> };

export function queuePreferenceSave(queue: PreferenceSaveQueue, save: () => Promise<unknown>): Promise<void> {
  queue.current = queue.current.catch(() => undefined).then(async () => {
    await save();
  });
  return queue.current;
}
