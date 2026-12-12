export function isTopmostDialog(dialogs: readonly unknown[], current: unknown): boolean {
  return current != null && dialogs[dialogs.length - 1] === current;
}
