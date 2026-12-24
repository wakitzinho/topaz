import { listFiles } from './api';

export async function collectFolders(
  vault: string,
  dir = '',
  folders: string[] = [],
): Promise<string[]> {
  const response = await listFiles(vault, dir);
  for (const entry of response.entries) {
    if (entry.kind === 'folder') {
      folders.push(entry.path);
      await collectFolders(vault, entry.path, folders);
    }
  }
  return folders;
}
