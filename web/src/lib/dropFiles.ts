import { createNote, fileOperationErrorMessage, uploadAttachment } from './api';
import { isImagePath } from './attachments';
import { collectFilesFromEntries } from './folderImport';
import type { ImportFile } from './folderImport';
import { joinVaultPath } from './routes';

/** A file dropped from the OS, with its path relative to the dropped item. */
export type DroppedFile = ImportFile;

export interface DropUploadResult {
  added: string[];
  failures: string[];
}

export function isMarkdownFile(name: string): boolean {
  return name.toLowerCase().endsWith('.md');
}

/** Whether Topaz can store and show a dropped file (notes and images only). */
export function isSupportedDroppedFile(path: string): boolean {
  return isMarkdownFile(path) || isImagePath(path);
}

async function readText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  const bytes = await file.arrayBuffer();
  return new TextDecoder().decode(bytes);
}

/**
 * Collect the files from an OS drop. Folders dropped from the OS arrive as
 * directory entries and are walked recursively; where the browser exposes no
 * entries, fall back to the flat file list.
 */
export async function collectDroppedFiles(
  dataTransfer: DataTransfer | null | undefined,
): Promise<DroppedFile[]> {
  if (!dataTransfer) return [];

  const items = Array.from(dataTransfer.items ?? []);
  const entries: FileSystemEntry[] = [];
  let unreadable = false;
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry) {
      entries.push(entry);
    } else {
      unreadable = true;
    }
  }
  if (entries.length > 0 && !unreadable) {
    try {
      const collected = await collectFilesFromEntries(entries);
      if (collected.length > 0) return collected;
    } catch {
      // Fall through to the flat file list below.
    }
  }

  return Array.from(dataTransfer.files ?? []).map((file) => ({
    file,
    path: file.name,
  }));
}

/**
 * Add dropped files to `destination` ('' is the vault root), creating any
 * subfolders implied by dropped folders. Markdown files become notes and
 * images become attachments; anything else is reported, never stored
 * invisibly. Existing files are left untouched and reported as failures.
 */
export async function uploadDroppedFiles(
  vault: string,
  destination: string,
  dropped: DroppedFile[],
): Promise<DropUploadResult> {
  const added: string[] = [];
  const failures: string[] = [];

  for (const item of dropped) {
    const segments = item.path.split('/').filter(Boolean);
    const leaf = segments[segments.length - 1] ?? item.file.name;
    const targetPath = joinVaultPath(destination, segments.join('/'));

    if (segments.some((segment) => segment.startsWith('.'))) {
      failures.push(`${leaf} (hidden files are skipped)`);
      continue;
    }
    if (!isSupportedDroppedFile(leaf)) {
      failures.push(
        `${leaf} (only .md notes and png, jpg, gif, webp or avif images can be added)`,
      );
      continue;
    }

    try {
      if (isMarkdownFile(leaf)) {
        const content = await readText(item.file);
        await createNote(vault, { path: targetPath, content });
      } else {
        await uploadAttachment(vault, targetPath, item.file);
      }
      added.push(targetPath);
    } catch (error) {
      failures.push(
        fileOperationErrorMessage(error, `could not add ${leaf}`),
      );
    }
  }

  return { added, failures };
}
