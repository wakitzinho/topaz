export interface MovedNoteInfo {
  path: string;
  baseHash?: string;
  title?: string;
  content?: string;
}

const movedPaths = new Map<string, MovedNoteInfo>();

/** Remember where an open note moved so its editor can flush to the new path. */
export function registerMovedNotePath(
  from: string,
  to: string,
  info: Omit<MovedNoteInfo, 'path'> = {},
): void {
  if (from === to) return;
  movedPaths.set(from, { path: to, ...info });
}

/** Return the destination for a moved note, clearing the pending mapping. */
export function consumeMovedNotePath(path: string): MovedNoteInfo | null {
  const destination = movedPaths.get(path);
  if (destination === undefined) return null;
  movedPaths.delete(path);
  return destination;
}
