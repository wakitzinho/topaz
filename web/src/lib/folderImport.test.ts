import { describe, expect, it } from 'vitest';
import { collectDroppedFolder, folderFromFileList } from './folderImport';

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
