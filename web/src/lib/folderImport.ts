export interface ImportFile {
  file: File;
  path: string;
}

export interface CollectedFolder {
  name: string;
  files: ImportFile[];
  totalBytes: number;
}

const ZIP_LOCAL_SIG = 0x04034b50;
const ZIP_CENTRAL_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_EOCD_MIN_SIZE = 22;
const ZIP_MAX_COMMENT = 0xffff;

function makeFolder(name: string, files: ImportFile[]): CollectedFolder {
  return {
    name: name || 'vault',
    files,
    totalBytes: files.reduce((sum, item) => sum + item.file.size, 0),
  };
}

export function isZipFile(file: File): boolean {
  const type = file.type.toLowerCase();
  return (
    file.name.toLowerCase().endsWith('.zip') ||
    type === 'application/zip' ||
    type === 'application/x-zip-compressed'
  );
}

function stripExtension(name: string): string {
  const stem = name.replace(/\.[^.]+$/, '').trim();
  return stem || 'vault';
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

function readDirectoryEntries(
  reader: FileSystemDirectoryReader,
): Promise<FileSystemEntry[]> {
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

async function readFileEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(
      (found) => resolve(found),
      (error) => reject(error instanceof Error ? error : new Error('could not read file')),
    );
  });
}

async function walkEntry(
  entry: FileSystemEntry,
  parentPath: string,
  files: ImportFile[],
): Promise<void> {
  const path = parentPath ? `${parentPath}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await readFileEntry(entry as FileSystemFileEntry);
    files.push({ file, path });
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children = await readDirectoryEntries(reader);
    for (const child of children) {
      await walkEntry(child, path, files);
    }
  }
}

/** Collect a folder dropped from the OS, with paths relative to the vault root. */
export async function collectDroppedFolder(
  entry: FileSystemEntry,
): Promise<CollectedFolder> {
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

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('this browser cannot unzip .zip files; choose the folder instead');
  }
  const body = new Response(toArrayBuffer(data)).body;
  if (!body) {
    throw new Error('could not unzip that file');
  }
  const stream = body.pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function normalizeArchive(name: string, files: ImportFile[]): CollectedFolder {
  if (files.length === 0) {
    throw new Error('that .zip archive has no files');
  }
  const tops = new Set(files.map((item) => item.path.split('/')[0]));
  const canStripTop =
    tops.size === 1 && files.every((item) => item.path.includes('/'));
  if (canStripTop) {
    const [top] = tops;
    const prefix = `${top}/`;
    return makeFolder(
      top,
      files.map((item) => ({ ...item, path: item.path.slice(prefix.length) })),
    );
  }
  return makeFolder(name, files);
}

/** Read a `.zip` export (for example an Obsidian vault export) in the browser. */
export async function vaultFromZipFile(file: File): Promise<CollectedFolder> {
  if (!isZipFile(file)) {
    throw new Error('choose a .zip file, or choose the vault folder instead');
  }
  if (file.size < ZIP_EOCD_MIN_SIZE) {
    throw new Error('that file is not a valid .zip archive');
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  let eocd = -1;
  const searchStart = Math.max(0, bytes.length - ZIP_EOCD_MIN_SIZE - ZIP_MAX_COMMENT);
  for (let offset = bytes.length - ZIP_EOCD_MIN_SIZE; offset >= searchStart; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_EOCD_SIG) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error('that file is not a valid .zip archive');
  }

  const entryCount = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  let centralOffset = view.getUint32(eocd + 16, true);
  if (
    entryCount === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    throw new Error('zip64 .zip archives are not supported');
  }
  if (centralOffset + centralSize > bytes.length) {
    throw new Error('that .zip archive is damaged');
  }

  const decoder = new TextDecoder();
  const files: ImportFile[] = [];
  const seenPaths = new Set<string>();

  for (let index = 0; index < entryCount; index += 1) {
    if (
      centralOffset + 46 > bytes.length ||
      view.getUint32(centralOffset, true) !== ZIP_CENTRAL_SIG
    ) {
      throw new Error('that .zip archive is damaged');
    }
    const flags = view.getUint16(centralOffset + 8, true);
    const method = view.getUint16(centralOffset + 10, true);
    const compressedSize = view.getUint32(centralOffset + 20, true);
    const uncompressedSize = view.getUint32(centralOffset + 24, true);
    const nameLength = view.getUint16(centralOffset + 28, true);
    const extraLength = view.getUint16(centralOffset + 30, true);
    const commentLength = view.getUint16(centralOffset + 32, true);
    const localOffset = view.getUint32(centralOffset + 42, true);

    const headerEnd =
      centralOffset + 46 + nameLength + extraLength + commentLength;
    if (headerEnd > bytes.length) {
      throw new Error('that .zip archive is damaged');
    }
    const rawName = decoder.decode(
      bytes.subarray(centralOffset + 46, centralOffset + 46 + nameLength),
    );
    centralOffset = headerEnd;

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      throw new Error('zip64 .zip archives are not supported');
    }
    if (flags & 0x1) {
      throw new Error('.zip archives with passwords are not supported');
    }

    const normalized = rawName.replace(/\\/g, '/');
    if (normalized.endsWith('/')) continue;
    if (normalized.startsWith('__MACOSX/')) continue;

    if (
      normalized.startsWith('/') ||
      normalized.includes('\0') ||
      /^[a-zA-Z]:/.test(normalized)
    ) {
      throw new Error('that .zip archive contains an unsafe file path');
    }
    const parts = normalized
      .split('/')
      .filter((part) => part !== '' && part !== '.');
    if (parts.includes('..')) {
      throw new Error('that .zip archive contains an unsafe file path');
    }
    if (parts.length === 0) continue;
    const path = parts.join('/');
    if (seenPaths.has(path)) continue;

    if (
      localOffset + 30 > bytes.length ||
      view.getUint32(localOffset, true) !== ZIP_LOCAL_SIG
    ) {
      throw new Error('that .zip archive is damaged');
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) {
      throw new Error('that .zip archive is damaged');
    }

    const compressed = bytes.subarray(dataStart, dataEnd);
    let content: Uint8Array;
    if (method === 0) {
      content = compressed.slice();
    } else if (method === 8) {
      content = await inflateRaw(compressed);
    } else {
      throw new Error(`unsupported compression in .zip archive for ${parts.at(-1)}`);
    }

    seenPaths.add(path);
    const leaf = parts[parts.length - 1];
    files.push({
      file: new File([toArrayBuffer(content)], leaf, {
        lastModified: file.lastModified,
      }),
      path,
    });
  }

  return normalizeArchive(stripExtension(file.name), files);
}

/**
 * Collect every file under the given dropped OS entries, keeping paths
 * relative to the drop itself (a dropped folder keeps its own name).
 */
export async function collectFilesFromEntries(
  entries: FileSystemEntry[],
): Promise<ImportFile[]> {
  const files: ImportFile[] = [];
  for (const entry of entries) {
    await walkEntry(entry, '', files);
  }
  return files;
}

/** Wrap loose files picked or dropped from the OS as a flat vault. */
export function vaultFromFiles(fileList: File[]): CollectedFolder | null {
  if (fileList.length === 0) return null;
  return makeFolder('vault', fileList.map((file) => ({ file, path: file.name })));
}

/**
 * Collect anything dropped on a vault import drop zone: a folder, a `.zip`
 * export, or one or more loose files.
 */
export async function collectDroppedVault(
  entries: FileSystemEntry[],
): Promise<CollectedFolder> {
  if (entries.length === 0) {
    throw new Error('drop a folder, .zip, or files to import');
  }
  if (entries.length === 1 && entries[0].isDirectory) {
    return collectDroppedFolder(entries[0]);
  }
  if (entries.some((entry) => entry.isDirectory)) {
    throw new Error('drop one folder at a time');
  }

  if (entries.length === 1) {
    const file = await readFileEntry(entries[0] as FileSystemFileEntry);
    if (isZipFile(file)) {
      return vaultFromZipFile(file);
    }
    return makeFolder(stripExtension(file.name), [
      { file, path: file.name },
    ]);
  }

  const files: ImportFile[] = [];
  for (const entry of entries) {
    const file = await readFileEntry(entry as FileSystemFileEntry);
    if (isZipFile(file)) {
      throw new Error('drop a folder, .zip, or files to import');
    }
    files.push({ file, path: file.name });
  }
  return makeFolder('vault', files);
}
