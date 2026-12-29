import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CanvasView } from './CanvasView';
import {
  ApiError,
  getCanvas,
  getNote,
  listFiles,
  putCanvas,
} from '../lib/api';
import type { CanvasResponse, Note } from '../lib/types';

vi.mock('../lib/api', () => {
  class ApiError extends Error {
    status: number;
    payload: unknown;
    constructor(status: number, payload: unknown) {
      super(
        payload && typeof payload === 'object' && 'error' in payload
          ? String((payload as { error: unknown }).error)
          : `status ${status}`,
      );
      this.status = status;
      this.payload = payload;
    }
  }
  return {
    ApiError,
    getCanvas: vi.fn(),
    putCanvas: vi.fn(),
    getNote: vi.fn(),
    listFiles: vi.fn(),
    uploadAttachment: vi.fn(),
    uploadDroppedFiles: vi.fn(),
    collectDroppedFiles: vi.fn(),
    createCanvas: vi.fn(),
    createNote: vi.fn(),
    moveNote: vi.fn(),
    copyNote: vi.fn(),
    deleteNote: vi.fn(),
    deleteAttachment: vi.fn(),
    getSettings: vi.fn(),
    putSettings: vi.fn(),
    uploadFont: vi.fn(),
    deleteFont: vi.fn(),
    logout: vi.fn(),
    canvasConflictFromError: vi.fn((error: unknown) => {
      if (error instanceof ApiError && error.status === 409) {
        const current =
          (error.payload as { current?: CanvasResponse | null } | undefined)?.current ?? null;
        return { current };
      }
      return null;
    }),
    fileOperationErrorMessage: vi.fn((_error: unknown, fallback: string) => fallback),
  };
});

const mockedGetCanvas = vi.mocked(getCanvas);
const mockedPutCanvas = vi.mocked(putCanvas);
const mockedGetNote = vi.mocked(getNote);
const mockedListFiles = vi.mocked(listFiles);

function canvasResponse(
  nodes: unknown[],
  edges: unknown[] = [],
  extra: Record<string, unknown> = {},
  hash = 'hash-1',
): CanvasResponse {
  return {
    path: 'board.canvas',
    content: `${JSON.stringify({ nodes, edges, ...extra }, null, 2)}\n`,
    hash,
    mtime: 1000,
  };
}

function note(path: string, title: string, content: string): Note {
  return { path, title, content, hash: 'note-hash', mtime: 1 };
}

function renderCanvas(
  options: {
    onOpenNote?: (path: string) => void;
    onStatusChange?: (status: string) => void;
  } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <CanvasView
          vault="main"
          path="board.canvas"
          onOpenNote={options.onOpenNote ?? (() => undefined)}
          onStatusChange={options.onStatusChange}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockedGetCanvas.mockReset();
  mockedPutCanvas.mockReset();
  mockedGetNote.mockReset();
  mockedListFiles.mockReset();
  mockedListFiles.mockResolvedValue({ path: '', entries: [] });
  mockedGetNote.mockImplementation(async (_vault, path) => {
    if (path === 'Notes/Plan.md') {
      return note('Notes/Plan.md', 'Plan', '# Plan\n\nNote body');
    }
    throw new ApiError(404, { error: 'not found' });
  });
  mockedPutCanvas.mockImplementation(async (_vault, payload) => ({
    path: payload.path,
    content: payload.content,
    hash: 'hash-2',
    mtime: 2000,
  }));
});

describe('CanvasView', () => {
  it('renders text, note, image and placeholder cards and edges', async () => {
    mockedGetCanvas.mockResolvedValue(
      canvasResponse(
        [
          {
            id: 't1',
            type: 'text',
            x: 100,
            y: 80,
            width: 260,
            height: 140,
            text: '# Hello\n\nsome **bold** text',
          },
          {
            id: 'f1',
            type: 'file',
            x: 500,
            y: 80,
            width: 320,
            height: 240,
            file: 'Notes/Plan.md',
          },
          {
            id: 'i1',
            type: 'file',
            x: 500,
            y: 400,
            width: 320,
            height: 200,
            file: 'pictures/chart.png',
          },
          {
            id: 'g1',
            type: 'group',
            x: 0,
            y: 0,
            width: 900,
            height: 700,
            label: 'Group',
          },
        ],
        [
          {
            id: 'e1',
            fromNode: 't1',
            toNode: 'f1',
            fromSide: 'right',
            toSide: 'left',
            label: 'leads to',
          },
        ],
        { customTop: 'kept' },
      ),
    );

    const { container } = renderCanvas();
    expect(await screen.findByText('Note body')).toBeInTheDocument();

    const textCard = container.querySelector('[data-node-id="t1"]') as HTMLElement;
    expect(textCard.querySelector('.topaz-canvas-card-label')?.textContent).toBe('Hello');
    expect(textCard.querySelector('h1')?.textContent).toBe('Hello');
    expect(textCard.querySelector('strong')?.textContent).toBe('bold');
    expect(textCard.getAttribute('style')).toContain('left: 100px');
    expect(textCard.getAttribute('style')).toContain('top: 80px');

    const noteCard = container.querySelector('[data-node-id="f1"]') as HTMLElement;
    expect(noteCard.querySelector('.topaz-canvas-card-label')?.textContent).toBe('Plan');
    expect(noteCard.textContent).toContain('Note body');

    const imageCard = container.querySelector('[data-node-id="i1"]') as HTMLElement;
    expect(imageCard.querySelector('.topaz-canvas-card-label')?.textContent).toBe(
      'chart.png',
    );
    expect(imageCard.querySelector('img')?.getAttribute('src')).toBe(
      '/api/vaults/main/attachments/pictures/chart.png',
    );

    const placeholder = container.querySelector('[data-node-id="g1"]') as HTMLElement;
    expect(placeholder.dataset.kind).toBe('placeholder');
    expect(placeholder.textContent).toContain('group');
    expect(placeholder.textContent).toContain('Group');
    expect(placeholder.getAttribute('tabindex')).toBeNull();

    expect(screen.getByRole('button', { name: 'leads to' })).toBeInTheDocument();
  });

  it('spawns a text card from the bottom toolbar, edits it and saves with baseHash', async () => {
    mockedGetCanvas.mockResolvedValue(canvasResponse([]));
    const { container } = renderCanvas();
    expect(await screen.findByText('this canvas is empty')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'add text card' }));
    const textarea = screen.getByLabelText('edit text card');
    fireEvent.change(textarea, { target: { value: 'New idea' } });
    fireEvent.blur(textarea);

    expect(container.querySelector('h1')).toBeNull();
    expect(screen.getAllByText('New idea').length).toBeGreaterThanOrEqual(1);

    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(mockedPutCanvas).toHaveBeenCalled());
    const call = mockedPutCanvas.mock.calls[0][1];
    expect(call.path).toBe('board.canvas');
    expect(call.baseHash).toBe('hash-1');
    const saved = JSON.parse(call.content) as {
      nodes: Array<{ type: string; text?: string }>;
      edges: unknown[];
    };
    expect(saved.nodes).toHaveLength(1);
    expect(saved.nodes[0]).toMatchObject({ type: 'text', text: 'New idea' });
    expect(saved.edges).toEqual([]);
  });

  it('edits a text card inline on double-click and commits with Escape', async () => {
    mockedGetCanvas.mockResolvedValue(
      canvasResponse([
        {
          id: 't1',
          type: 'text',
          x: 0,
          y: 0,
          width: 260,
          height: 140,
          text: 'hello',
        },
      ]),
    );
    const { container } = renderCanvas();
    await waitFor(() =>
      expect(container.querySelector('[data-node-id="t1"]')).not.toBeNull(),
    );
    const card = container.querySelector('[data-node-id="t1"]') as HTMLElement;
    expect(card.querySelector('.topaz-md-preview')?.textContent).toBe('hello');

    fireEvent.doubleClick(card);
    const textarea = screen.getByLabelText('edit text card') as HTMLTextAreaElement;
    expect(textarea.value).toBe('hello');
    fireEvent.change(textarea, { target: { value: '# Updated\n\nwith **bold**' } });
    fireEvent.keyDown(textarea, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByLabelText('edit text card')).toBeNull());
    expect(card.querySelector('h1')?.textContent).toBe('Updated');
    expect(card.querySelector('strong')?.textContent).toBe('bold');
  });

  it('opens the real note tab when double-clicking a note card', async () => {
    mockedGetCanvas.mockResolvedValue(
      canvasResponse([
        {
          id: 'f1',
          type: 'file',
          x: 0,
          y: 0,
          width: 320,
          height: 240,
          file: 'Notes/Plan.md',
        },
      ]),
    );
    const onOpenNote = vi.fn();
    const { container } = renderCanvas({ onOpenNote });
    await screen.findByText('Note body');
    const card = container.querySelector('[data-node-id="f1"]') as HTMLElement;
    fireEvent.doubleClick(card);
    expect(onOpenNote).toHaveBeenCalledWith('Notes/Plan.md');
  });

  it('selects a card, changes its color and deletes it with its edges', async () => {
    mockedGetCanvas.mockResolvedValue(
      canvasResponse(
        [
          { id: 't1', type: 'text', x: 0, y: 0, width: 260, height: 140, text: 'first' },
          { id: 't2', type: 'text', x: 400, y: 0, width: 260, height: 140, text: 'second' },
        ],
        [{ id: 'e1', fromNode: 't1', toNode: 't2', fromSide: 'right', toSide: 'left' }],
      ),
    );
    const { container } = renderCanvas();
    await waitFor(() =>
      expect(container.querySelector('[data-node-id="t1"]')).not.toBeNull(),
    );
    const card = container.querySelector('[data-node-id="t1"]') as HTMLElement;
    fireEvent.pointerDown(card, { button: 0 });
    await waitFor(() =>
      expect(card.getAttribute('data-selected')).toBe('true'),
    );

    const toolbar = await screen.findByRole('toolbar', { name: 'card actions' });
    await userEvent.click(within(toolbar).getByRole('button', { name: 'card color' }));
    const popover = await screen.findByRole('dialog', { name: 'card color' });
    expect(
      within(popover).getAllByRole('button').length,
    ).toBeGreaterThanOrEqual(8);
    await userEvent.click(within(popover).getByRole('button', { name: 'brick red' }));

    expect(card.getAttribute('data-colored')).toBe('true');
    expect(card.getAttribute('style')).toContain('--card-color: #bf5a4e');

    await userEvent.click(
      within(screen.getByRole('toolbar', { name: 'card actions' })).getByRole('button', {
        name: 'delete card',
      }),
    );
    await waitFor(() =>
      expect(container.querySelector('[data-node-id="t1"]')).toBeNull(),
    );
    expect(container.querySelector('[data-node-id="t2"]')).not.toBeNull();
    expect(container.querySelectorAll('.topaz-canvas-edge-hit')).toHaveLength(0);

    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(mockedPutCanvas).toHaveBeenCalled());
    const saved = JSON.parse(
      mockedPutCanvas.mock.calls[mockedPutCanvas.mock.calls.length - 1][1].content,
    ) as {
      nodes: Array<{ id: string }>;
      edges: unknown[];
    };
    expect(saved.nodes.map((node) => node.id)).toEqual(['t2']);
    expect(saved.edges).toEqual([]);
  });

  it('connects two cards from a connector dot via keyboard activation', async () => {
    mockedGetCanvas.mockResolvedValue(
      canvasResponse([
        { id: 't1', type: 'text', x: 0, y: 0, width: 260, height: 140, text: 'first' },
        { id: 't2', type: 'text', x: 400, y: 0, width: 260, height: 140, text: 'second' },
      ]),
    );
    const { container } = renderCanvas();
    await waitFor(() =>
      expect(container.querySelector('[data-node-id="t1"]')).not.toBeNull(),
    );
    const dot = container.querySelector(
      '[data-node-id="t1"] [data-connector="right"]',
    ) as HTMLElement;
    expect(dot.tagName).toBe('BUTTON');
    expect(dot.getAttribute('aria-label')).toBe('connect from right');
    fireEvent.click(dot);
    await waitFor(() =>
      expect(container.querySelectorAll('.topaz-canvas-edge-hit')).toHaveLength(1),
    );
    const edge = container.querySelector('.topaz-canvas-edge-line');
    expect(edge?.getAttribute('d')).toContain('M 260 70');
    expect(edge?.getAttribute('d')).toContain('400 70');
    expect(edge?.getAttribute('data-selected')).toBe('true');
  });

  it('opens the note picker modal and spawns the chosen note', async () => {
    mockedGetCanvas.mockResolvedValue(canvasResponse([]));
    mockedListFiles.mockResolvedValue({
      path: '',
      entries: [{ name: 'Plan.md', path: 'Notes/Plan.md', kind: 'note' }],
    });
    const { container } = renderCanvas();
    await screen.findByText('this canvas is empty');

    await userEvent.click(screen.getByRole('button', { name: 'add note card' }));
    const dialog = await screen.findByRole('dialog', { name: 'insert note' });
    const option = await within(dialog).findByRole('option', { name: /Plan/ });
    await userEvent.click(option);

    await waitFor(() =>
      expect(container.querySelector('[data-node-id]')).not.toBeNull(),
    );
    const card = container.querySelector('[data-node-id]') as HTMLElement;
    expect(card.textContent).toContain('Note body');
  });

  it('defers the note picker until a toolbar drag is released and spawns at the drop point', async () => {
    mockedGetCanvas.mockResolvedValue(canvasResponse([]));
    mockedListFiles.mockResolvedValue({
      path: '',
      entries: [{ name: 'Plan.md', path: 'Notes/Plan.md', kind: 'note' }],
    });
    const { container } = renderCanvas();
    await screen.findByText('this canvas is empty');
    const view = screen.getByTestId('canvas-view');
    vi.spyOn(view, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 800,
      width: 1000,
      height: 800,
      toJSON: () => ({}),
    });

    const button = screen.getByRole('button', { name: 'add note card' });
    fireEvent.pointerDown(button, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 250 });
    expect(screen.queryByRole('dialog', { name: 'insert note' })).toBeNull();

    fireEvent.pointerUp(window, { clientX: 300, clientY: 250 });
    const dialog = await screen.findByRole('dialog', { name: 'insert note' });
    await userEvent.click(await within(dialog).findByRole('option', { name: /Plan/ }));

    await waitFor(() =>
      expect(container.querySelector('[data-node-id]')).not.toBeNull(),
    );
    const card = container.querySelector('[data-node-id]') as HTMLElement;
    expect(card.getAttribute('style')).toContain('left: 170px');
    expect(card.getAttribute('style')).toContain('top: 160px');
  });

  it('creates a text card on double-clicking empty canvas', async () => {
    mockedGetCanvas.mockResolvedValue(canvasResponse([]));
    renderCanvas();
    const view = await screen.findByTestId('canvas-view');
    fireEvent.doubleClick(view, { clientX: 200, clientY: 150 });
    expect(screen.getByLabelText('edit text card')).toBeInTheDocument();
  });

  it('zooms with the right rail', async () => {
    mockedGetCanvas.mockResolvedValue(canvasResponse([]));
    renderCanvas();
    await screen.findByText('this canvas is empty');
    expect(screen.getByTestId('canvas-zoom')).toHaveTextContent('100%');
    await userEvent.click(screen.getByRole('button', { name: 'zoom in' }));
    expect(screen.getByTestId('canvas-zoom')).toHaveTextContent('120%');
    await userEvent.click(screen.getByRole('button', { name: 'zoom out' }));
    expect(screen.getByTestId('canvas-zoom')).toHaveTextContent('100%');
    await userEvent.click(screen.getByRole('button', { name: 'zoom in' }));
    await userEvent.click(screen.getByRole('button', { name: 'zoom to 100%' }));
    expect(screen.getByTestId('canvas-zoom')).toHaveTextContent('100%');
  });

  it('shows a conflict banner when the canvas changed on disk', async () => {
    mockedGetCanvas.mockResolvedValue(
      canvasResponse([
        { id: 't1', type: 'text', x: 0, y: 0, width: 260, height: 140, text: 'mine' },
      ]),
    );
    mockedPutCanvas.mockRejectedValueOnce(
      new ApiError(409, {
        error: 'canvas changed on disk',
        current: canvasResponse([
          { id: 't1', type: 'text', x: 0, y: 0, width: 260, height: 140, text: 'theirs' },
        ], [], {}, 'hash-disk'),
      }),
    );
    const { container } = renderCanvas();
    await waitFor(() =>
      expect(container.querySelector('[data-node-id="t1"]')).not.toBeNull(),
    );
    const card = container.querySelector('[data-node-id="t1"]') as HTMLElement;
    fireEvent.pointerDown(card, { button: 0 });
    await waitFor(() => expect(card.getAttribute('data-selected')).toBe('true'));
    // Nudge happens through the card's keydown handler.
    fireEvent.keyDown(card, { key: 'ArrowRight' });
    await waitFor(() =>
      expect(card.getAttribute('style')).toContain('left: 1px'),
    );

    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(await screen.findByText('this canvas changed on disk')).toBeInTheDocument();
  });

  it('edits a text card after deselecting, from the toolbar, and changes its font size', async () => {
    mockedGetCanvas.mockResolvedValue(
      canvasResponse([
        { id: 't1', type: 'text', x: 0, y: 0, width: 220, height: 110, text: 'hello' },
      ]),
    );
    const { container } = renderCanvas();
    await waitFor(() =>
      expect(container.querySelector('[data-node-id="t1"]')).not.toBeNull(),
    );
    const card = container.querySelector('[data-node-id="t1"]') as HTMLElement;

    // Select and use the toolbar edit button.
    fireEvent.pointerDown(card, { button: 0 });
    const toolbar = await screen.findByRole('toolbar', { name: 'card actions' });
    await userEvent.click(within(toolbar).getByRole('button', { name: 'edit card text' }));
    const textarea = screen.getByLabelText('edit text card');
    fireEvent.change(textarea, { target: { value: 'edited once' } });
    fireEvent.keyDown(textarea, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText('edit text card')).toBeNull());
    expect(card.querySelector('.topaz-md-preview')?.textContent).toBe('edited once');

    // Deselect by clicking the background, then double-click to edit again.
    const view = screen.getByTestId('canvas-view');
    fireEvent.pointerDown(view, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(view, { pointerId: 1 });
    await waitFor(() => expect(card.getAttribute('data-selected')).toBe('false'));

    fireEvent.doubleClick(card);
    const secondEditor = screen.getByLabelText('edit text card');
    fireEvent.change(secondEditor, { target: { value: 'edited twice' } });
    fireEvent.blur(secondEditor);
    await waitFor(() => expect(screen.queryByLabelText('edit text card')).toBeNull());
    expect(card.querySelector('.topaz-md-preview')?.textContent).toBe('edited twice');

    // Font size control next to the color control.
    fireEvent.pointerDown(card, { button: 0 });
    const toolbarAgain = await screen.findByRole('toolbar', { name: 'card actions' });
    await userEvent.click(
      within(toolbarAgain).getByRole('button', { name: 'card font size' }),
    );
    const fontDialog = await screen.findByRole('dialog', { name: 'card font size' });
    await userEvent.click(within(fontDialog).getByRole('button', { name: '20px' }));
    expect(card.getAttribute('data-font-size')).toBe('20');
    expect(card.getAttribute('style')).toContain('--card-font-size: 20px');

    const input = within(fontDialog).getByLabelText('font size in pixels');
    fireEvent.change(input, { target: { value: '26' } });
    fireEvent.blur(input);
    expect(card.getAttribute('data-font-size')).toBe('26');
    expect(card.getAttribute('style')).toContain('--card-font-size: 26px');

    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(mockedPutCanvas).toHaveBeenCalled());
    const saved = JSON.parse(
      mockedPutCanvas.mock.calls[mockedPutCanvas.mock.calls.length - 1][1].content,
    ) as { nodes: Array<{ text?: string; fontSize?: number }> };
    expect(saved.nodes[0].text).toBe('edited twice');
    expect(saved.nodes[0].fontSize).toBe(26);
  });

  it('sizes image cards to the picture and scrolls long note cards without zooming', async () => {
    mockedGetCanvas.mockResolvedValue(
      canvasResponse([
        {
          id: 'n1',
          type: 'file',
          x: 0,
          y: 0,
          width: 260,
          height: 180,
          file: 'Notes/Plan.md',
        },
        {
          id: 'i1',
          type: 'file',
          x: 400,
          y: 0,
          width: 240,
          height: 160,
          file: 'pictures/chart.png',
        },
      ]),
    );
    mockedListFiles.mockResolvedValue({
      path: '',
      entries: [
        {
          name: 'chart.png',
          path: 'pictures/chart.png',
          kind: 'attachment',
        },
      ],
    });
    const { container } = renderCanvas();
    await screen.findByText('Note body');
    await waitFor(() =>
      expect(container.querySelector('[data-node-id="i1"] img')).not.toBeNull(),
    );

    // Existing mismatched image snaps to the picture's aspect ratio.
    const existingImage = container.querySelector(
      '[data-node-id="i1"] img',
    ) as HTMLImageElement;
    Object.defineProperty(existingImage, 'naturalWidth', { value: 800, configurable: true });
    Object.defineProperty(existingImage, 'naturalHeight', { value: 400, configurable: true });
    fireEvent.load(existingImage);
    await waitFor(() =>
      expect(container.querySelector('[data-node-id="i1"]')?.getAttribute('style')).toContain(
        'width: 240px; height: 120px',
      ),
    );

    // Newly spawned image cards use the picture's natural dimensions.
    await userEvent.click(screen.getByRole('button', { name: 'add picture card' }));
    const dialog = await screen.findByRole('dialog', { name: 'insert picture' });
    await userEvent.click(await within(dialog).findByRole('option', { name: /chart\.png/ }));
    await waitFor(() =>
      expect(container.querySelectorAll('.topaz-canvas-card[data-kind="image"]')).toHaveLength(2),
    );
    const cards = container.querySelectorAll('.topaz-canvas-card[data-kind="image"]');
    const newCard = cards[1] as HTMLElement;
    const newImage = newCard.querySelector('img') as HTMLImageElement;
    Object.defineProperty(newImage, 'naturalWidth', { value: 800, configurable: true });
    Object.defineProperty(newImage, 'naturalHeight', { value: 400, configurable: true });
    fireEvent.load(newImage);
    await waitFor(() =>
      expect(newCard.getAttribute('style')).toContain('width: 800px; height: 400px'),
    );

    // Long note cards scroll natively; wheel over the background still zooms.
    const noteBody = container.querySelector('.topaz-canvas-note-body') as HTMLElement;
    Object.defineProperty(noteBody, 'scrollHeight', { value: 600, configurable: true });
    Object.defineProperty(noteBody, 'clientHeight', { value: 100, configurable: true });
    fireEvent.wheel(noteBody, { deltaY: -120 });
    expect(screen.getByTestId('canvas-zoom')).toHaveTextContent('100%');
    fireEvent.wheel(screen.getByTestId('canvas-view'), { deltaY: -120 });
    expect(screen.getByTestId('canvas-zoom')).not.toHaveTextContent('100%');
  });
});
