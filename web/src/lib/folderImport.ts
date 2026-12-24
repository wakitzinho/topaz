export interface ImportFile {
  file: File;
  path: string;
}

export interface CollectedFolder {
  name: string;
  files: ImportFile[];
  totalBytes: number;
}

function makeFolder(name: string, files: ImportFile[]): CollectedFolder {
  return {
    name: name || 'vault',
    files,
    totalBytes: files.reduce((sum, item) => sum + item.file.size, 0),
  };
}

/** Read files picked through an `<input type="file" webkitdirectory>` field. */
export function folderFromFileList(fileList: File[]): CollectedFolder | null {
  if (fileList.length === 0) return null;
  const firstRelative = fileList[0].webkitRelativePath || fileList[0].name;
  const folderName = firstRelative.split('/')[0] || 'vault';
  const files: ImportFile[] = [];
  for (const file of fileList) {
    const relative = file.webkitRelativePath || file.name;
    const parts = relative.split('/');
    const path = parts.length > 1 ? parts.slice(1).join('/') : relative;
    if (!path) continue;
    files.push({ file, path });
  }
  return files.length > 0 ? makeFolder(folderName, files) : null;
}

function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const entries: FileSystemEntry[] = [];
    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(entries);
            return;
          }
          entries.push(...batch);
          readBatch();
        },
        (error) => reject(error instanceof Error ? error : new Error('could not read folder')),
      );
    };
    readBatch();
  });
}

async function walkEntry(
  entry: FileSystemEntry,
  parentPath: string,
  files: ImportFile[],
): Promise<void> {
  const path = parentPath ? `${parentPath}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(
        (found) => resolve(found),
        (error) => reject(error instanceof Error ? error : new Error('could not read file')),
      );
    });
    files.push({ file, path });
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children = await readAllEntries(reader);
    for (const child of children) {
      await walkEntry(child, path, files);
    }
  }
}

/** Collect a folder dropped from the OS, with paths relative to the vault root. */
export async function collectDroppedFolder(entry: FileSystemEntry): Promise<CollectedFolder> {
  if (!entry.isDirectory) {
    throw new Error('drop a folder, not a file');
  }
  const collected: ImportFile[] = [];
  await walkEntry(entry, '', collected);
  const prefix = `${entry.name}/`;
  const files = collected.map((item) => ({
    file: item.file,
    path: item.path.startsWith(prefix) ? item.path.slice(prefix.length) : item.path,
  }));
  return makeFolder(entry.name, files);
}
