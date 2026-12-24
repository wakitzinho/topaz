import { describe, expect, it } from 'vitest';
import {
  collectDroppedFolder,
  folderFromFileList,
  vaultFromZipFile,
} from './folderImport';

function withRelativePath(file: File, relativePath: string): File {
  Object.defineProperty(file, 'webkitRelativePath', {
    value: relativePath,
    configurable: true,
  });
  return file;
}

describe('folderFromFileList', () => {
  it('strips the top folder from relative paths', () => {
    const files = [
      withRelativePath(new File(['# Welcome'], 'welcome.md'), 'My Vault/welcome.md'),
      withRelativePath(new File(['# Child'], 'child.md'), 'My Vault/docs/child.md'),
    ];
    const folder = folderFromFileList(files);
    expect(folder).not.toBeNull();
    expect(folder?.name).toBe('My Vault');
    expect(folder?.files.map((item) => item.path)).toEqual([
      'welcome.md',
      'docs/child.md',
    ]);
    expect(folder?.totalBytes).toBe(9 + 7);
  });

  it('returns null for empty selections', () => {
    expect(folderFromFileList([])).toBeNull();
  });
});

class FakeFileEntry {
  isFile = true;
  isDirectory = false;
  name: string;
  private readonly content: string;

  constructor(name: string, content: string) {
    this.name = name;
    this.content = content;
  }

  file(success: (file: File) => void) {
    success(new File([this.content], this.name));
  }
}

class FakeDirEntry {
  isFile = false;
  isDirectory = true;
  name: string;
  private readonly children: Array<FakeDirEntry | FakeFileEntry>;

  constructor(name: string, children: Array<FakeDirEntry | FakeFileEntry>) {
    this.name = name;
    this.children = children;
  }

  createReader() {
    const children = this.children;
    let sent = false;
    return {
      readEntries(success: (entries: Array<FakeDirEntry | FakeFileEntry>) => void) {
        if (sent) {
          success([]);
          return;
        }
        sent = true;
        success(children);
      },
    };
  }
}

describe('collectDroppedFolder', () => {
  it('walks nested folders and strips the root folder name', async () => {
    const root = new FakeDirEntry('Vault', [
      new FakeFileEntry('welcome.md', 'hello'),
      new FakeDirEntry('docs', [new FakeFileEntry('child.md', 'child')]),
    ]);
    const folder = await collectDroppedFolder(root as unknown as FileSystemEntry);
    expect(folder.name).toBe('Vault');
    expect(folder.files.map((item) => item.path)).toEqual([
      'welcome.md',
      'docs/child.md',
    ]);
    expect(folder.totalBytes).toBe(5 + 5);
  });

  it('rejects single files', async () => {
    const file = new FakeFileEntry('note.md', 'hello');
    await expect(
      collectDroppedFolder(file as unknown as FileSystemEntry),
    ).rejects.toThrow('drop a folder, not a file');
  });
});

async function makeZip(
  entries: Array<{ path: string; content: string; deflate?: boolean }>,
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    const raw = encoder.encode(entry.content);
    let data = raw;
    let method = 0;
    if (entry.deflate) {
      const rawBuffer = new Uint8Array(raw).buffer;
      const body = new Response(rawBuffer).body;
      if (!body) throw new Error('no stream');
      const stream = body.pipeThrough(new CompressionStream('deflate-raw'));
      data = new Uint8Array(await new Response(stream).arrayBuffer());
      method = 8;
    }

    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);

    localParts.push(local);
    centralParts.push(central);
    offset += local.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + eocd.length);
  let position = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, position);
    position += part.length;
  }
  return out;
}

describe('vaultFromZipFile', () => {
  it('strips a shared root folder and reads stored and deflated entries', async () => {
    const bytes = await makeZip([
      { path: 'My Vault/', content: '' },
      { path: 'My Vault/welcome.md', content: '# Welcome\n' },
      { path: 'My Vault/docs/child.md', content: '# Child\n', deflate: true },
      { path: 'My Vault/.obsidian/app.json', content: '{}' },
      { path: '__MACOSX/My Vault/._welcome.md', content: 'junk' },
    ]);
    const zip = new File([new Uint8Array(bytes).buffer], 'My Vault.zip', {
      type: 'application/zip',
    });
    const folder = await vaultFromZipFile(zip);
    expect(folder.name).toBe('My Vault');
    expect(folder.files.map((item) => item.path)).toEqual([
      'welcome.md',
      'docs/child.md',
      '.obsidian/app.json',
    ]);
    const child = folder.files.find((item) => item.path === 'docs/child.md');
    expect(await child?.file.text()).toBe('# Child\n');
    expect(folder.totalBytes).toBe(10 + 8 + 2);
  });

  it('keeps root-level files and names the vault from the archive', async () => {
    const bytes = await makeZip([
      { path: 'welcome.md', content: 'hi' },
      { path: 'folder/note.md', content: 'nested' },
    ]);
    const folder = await vaultFromZipFile(
      new File([new Uint8Array(bytes).buffer], 'notes-export.zip'),
    );
    expect(folder.name).toBe('notes-export');
    expect(folder.files.map((item) => item.path)).toEqual([
      'welcome.md',
      'folder/note.md',
    ]);
  });

  it('rejects unsafe paths and non-zip files', async () => {
    const bytes = await makeZip([{ path: '../escape.md', content: 'nope' }]);
    await expect(
      vaultFromZipFile(new File([new Uint8Array(bytes).buffer], 'bad.zip')),
    ).rejects.toThrow('unsafe file path');
    await expect(
      vaultFromZipFile(new File(['# note'], 'note.md', { type: 'text/markdown' })),
    ).rejects.toThrow('choose a .zip file');
    await expect(
      vaultFromZipFile(new File(['not a zip'], 'fake.zip')),
    ).rejects.toThrow('not a valid .zip archive');
  });
});
