import { listFiles } from './api';
import type { FileEntry } from './types';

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

/** Every non-folder file in the vault (notes, attachments, canvases). */
export async function collectVaultFiles(
  vault: string,
  dir = '',
  out: FileEntry[] = [],
): Promise<FileEntry[]> {
  const response = await listFiles(vault, dir);
  for (const entry of response.entries) {
    if (entry.kind === 'folder') {
      await collectVaultFiles(vault, entry.path, out);
    } else {
      out.push(entry);
    }
  }
  return out;
}

/**
 * Resolve a wikilink/markdown-link target against the vault's file list.
 * Matches exact paths, suffix paths, then basenames (stem for notes without
 * extension), mirroring how Obsidian resolves links loosely.
 */
export function resolveVaultLink(
  target: string,
  files: Pick<FileEntry, 'path' | 'kind'>[],
): string | null {
  const clean = target
    .split('#')[0]
    .split('|')[0]
    .trim()
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const hasExtension = /\.[a-z0-9]{1,8}$/i.test(lower);
  const candidates = hasExtension ? [lower] : [lower, `${lower}.md`];

  for (const candidate of candidates) {
    const exact = files.find((file) => file.path.toLowerCase() === candidate);
    if (exact) return exact.path;
  }
  for (const candidate of candidates) {
    const suffix = `/${candidate}`;
    const matches = files.filter((file) => file.path.toLowerCase().endsWith(suffix));
    if (matches.length === 1) return matches[0].path;
  }

  const wanted = hasExtension ? lower : `${lower}.md`;
  const wantedBase = (wanted.split('/').pop() ?? wanted).replace(/\.[^.]*$/, '');
  const basenameMatches = files.filter((file) => {
    const name = (file.path.split('/').pop() ?? file.path).toLowerCase();
    const stem = name.replace(/\.[^.]*$/, '');
    return stem === wantedBase && (file.kind === 'note' || file.kind === 'attachment');
  });
  if (basenameMatches.length === 1) return basenameMatches[0].path;
  return null;
}
