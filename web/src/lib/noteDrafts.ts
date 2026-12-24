const drafts = new Map<string, string>();

function key(vault: string, path: string): string {
  return `${vault}\u0000${path}`;
}

/** Remember the editor's latest live content so file operations include unsaved edits. */
export function setNoteDraft(vault: string, path: string, content: string): void {
  drafts.set(key(vault, path), content);
}

export function getNoteDraft(vault: string, path: string): string | undefined {
  return drafts.get(key(vault, path));
}

export function clearNoteDraft(vault: string, path: string): void {
  drafts.delete(key(vault, path));
}
