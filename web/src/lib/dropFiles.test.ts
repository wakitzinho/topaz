import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNote, uploadAttachment } from './api';
import { collectDroppedFiles, uploadDroppedFiles } from './dropFiles';

vi.mock('./api', () => {
  class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    ApiError,
    createNote: vi.fn(),
    uploadAttachment: vi.fn(),
    fileOperationErrorMessage: vi.fn((error: unknown, fallback: string) =>
      error instanceof Error && error.message ? error.message : fallback,
    ),
  };
});

const mockedCreateNote = vi.mocked(createNote);
const mockedUploadAttachment = vi.mocked(uploadAttachment);

function mdFile(name: string, content = '# dropped\n'): File {
  return new File([content], name, { type: 'text/markdown' });
}

function imageFile(name: string): File {
  return new File(['png-bytes'], name, { type: 'image/png' });
}

beforeEach(() => {
  mockedCreateNote.mockReset();
  mockedCreateNote.mockResolvedValue({
    path: 'x.md',
    title: 'x',
    content: '',
    hash: 'hash',
    mtime: 1,
  });
  mockedUploadAttachment.mockReset();
  mockedUploadAttachment.mockResolvedValue({ path: 'x.png' });
});

describe('uploadDroppedFiles', () => {
  it('creates notes in the destination folder', async () => {
    const result = await uploadDroppedFiles('main', 'docs', [
      { file: mdFile('note.md'), path: 'note.md' },
    ]);

    expect(mockedCreateNote).toHaveBeenCalledWith('main', {
      path: 'docs/note.md',
      content: '# dropped\n',
    });
    expect(result).toEqual({ added: ['docs/note.md'], failures: [] });
  });

  it('creates notes at the vault root for an empty destination', async () => {
    const result = await uploadDroppedFiles('main', '', [
      { file: mdFile('note.md'), path: 'note.md' },
    ]);

    expect(mockedCreateNote).toHaveBeenCalledWith('main', {
      path: 'note.md',
      content: '# dropped\n',
    });
    expect(result.added).toEqual(['note.md']);
  });

  it('uploads images as attachments in the destination folder', async () => {
    const file = imageFile('chart.png');
    const result = await uploadDroppedFiles('main', 'pictures', [
      { file, path: 'chart.png' },
    ]);

    expect(mockedUploadAttachment).toHaveBeenCalledWith('main', 'pictures/chart.png', file);
    expect(result.added).toEqual(['pictures/chart.png']);
  });

  it('keeps subfolders from a dropped folder under the destination', async () => {
    const result = await uploadDroppedFiles('main', 'docs', [
      { file: mdFile('inner.md'), path: 'series/inner.md' },
    ]);

    expect(mockedCreateNote).toHaveBeenCalledWith('main', {
      path: 'docs/series/inner.md',
      content: '# dropped\n',
    });
    expect(result.added).toEqual(['docs/series/inner.md']);
  });

  it('reports unsupported and hidden files without uploading them', async () => {
    const result = await uploadDroppedFiles('main', '', [
      { file: new File(['pdf'], 'paper.pdf'), path: 'paper.pdf' },
      { file: mdFile('.hidden.md'), path: '.hidden.md' },
      { file: mdFile('ok.md'), path: 'ok.md' },
    ]);

    expect(mockedCreateNote).toHaveBeenCalledTimes(1);
    expect(result.added).toEqual(['ok.md']);
    expect(result.failures).toEqual([
      'paper.pdf (only .md notes and png, jpg, gif, webp or avif images can be added)',
      '.hidden.md (hidden files are skipped)',
    ]);
  });

  it('keeps going after a conflict and reports the failure', async () => {
    mockedCreateNote.mockRejectedValueOnce(new Error('a file or folder with that name already exists'));
    const result = await uploadDroppedFiles('main', '', [
      { file: mdFile('alpha.md'), path: 'alpha.md' },
      { file: mdFile('beta.md'), path: 'beta.md' },
    ]);

    expect(result.added).toEqual(['beta.md']);
    expect(result.failures).toEqual([
      'a file or folder with that name already exists',
    ]);
  });
});

describe('collectDroppedFiles', () => {
  it('falls back to the flat file list when no entries are exposed', async () => {
    const file = mdFile('plain.md');
    const dataTransfer = {
      items: [],
      files: [file],
    } as unknown as DataTransfer;

    await expect(collectDroppedFiles(dataTransfer)).resolves.toEqual([
      { file, path: 'plain.md' },
    ]);
  });

  it('walks dropped folder entries recursively', async () => {
    const inner = mdFile('inner.md');
    const directoryEntry = {
      name: 'series',
      isDirectory: true,
      isFile: false,
      createReader: () => {
        let calls = 0;
        return {
          readEntries: (callback: (entries: unknown[]) => void) => {
            calls += 1;
            callback(
              calls === 1
                ? [
                    {
                      name: 'inner.md',
                      isDirectory: false,
                      isFile: true,
                      file: (success: (file: File) => void) => success(inner),
                    },
                  ]
                : [],
            );
          },
        };
      },
    };
    const dataTransfer = {
      items: [
        {
          kind: 'file',
          webkitGetAsEntry: () => directoryEntry,
        },
      ],
      files: [],
    } as unknown as DataTransfer;

    await expect(collectDroppedFiles(dataTransfer)).resolves.toEqual([
      { file: inner, path: 'series/inner.md' },
    ]);
  });
});
