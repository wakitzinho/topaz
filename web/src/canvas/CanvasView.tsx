import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  Image as ImageIcon,
  Maximize,
  Minus,
  Plus,
  RotateCcw,
  SquarePen,
} from 'lucide-react';
import {
  ApiError,
  canvasConflictFromError,
  fileOperationErrorMessage,
  getCanvas,
  putCanvas,
  uploadAttachment,
} from '../lib/api';
import { isImagePath } from '../lib/attachments';
import { collectDroppedFiles, uploadDroppedFiles } from '../lib/dropFiles';
import type { SaveStatus } from '../lib/format';
import { invalidateVaultFiles } from '../lib/hooks';
import { collectVaultFiles, resolveVaultLink } from '../lib/vaultTree';
import type { CanvasResponse } from '../lib/types';
import { EmptyState } from '../components/EmptyState';
import { CanvasCard } from './CanvasCard';
import { CanvasEdges } from './CanvasEdges';
import type { ConnectDraft } from './CanvasEdges';
import { CardToolbar } from './CardToolbar';
import { CanvasPicker } from './CanvasPicker';
import {
  CANVAS_GRID_SIZE,
  clampZoom,
  fitView,
  nearestSide,
  pointInRect,
  resizeRect,
  screenToWorld,
  snapToGrid,
  zoomAtPoint,
} from './geometry';
import type { Point, ResizeDirection, Viewport } from './geometry';
import {
  CARD_DEFAULT_SIZES,
  connectNodes,
  deleteEdge,
  deleteNode,
  duplicateNode,
  minSizeFor,
  minSizeForNode,
  spawnCard,
} from './spawn';
import type { SpawnKind } from './spawn';
import { clampFontSize, nodeKind, parseCanvasContent, serializeCanvas } from './types';
import type { CanvasDocument, CanvasNode, CanvasSide } from './types';
import { loadViewport, saveViewport } from './viewport';

const AUTOSAVE_DELAY_MS = 600;

export interface CanvasViewProps {
  vault: string;
  path: string;
  onOpenNote: (path: string) => void;
  onStatusChange?: (status: SaveStatus) => void;
}

type Selection = { kind: 'node' | 'edge'; id: string };

type PickerState =
  | { kind: 'note' | 'image'; mode: 'modal' }
  | { kind: 'note' | 'image'; mode: 'anchored'; anchor: Point };

interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  viewX: number;
  viewY: number;
  moved: boolean;
}

function imageExtensionFor(file: File): string {
  const fromType: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/avif': 'avif',
  };
  if (file.type && fromType[file.type]) return fromType[file.type];
  const match = /\.(png|jpe?g|gif|webp|avif)$/i.exec(file.name);
  if (match) return match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  return 'png';
}

export function CanvasView({ vault, path, onOpenNote, onStatusChange }: CanvasViewProps) {
  const canvasQuery = useQuery({
    queryKey: ['canvas', vault, path],
    queryFn: () => getCanvas(vault, path),
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (canvasQuery.isPending) {
    return (
      <div
        role="status"
        className="flex h-full items-center justify-center bg-editor text-[12px] text-muted"
      >
        loading canvas…
      </div>
    );
  }

  if (canvasQuery.isError || !canvasQuery.data) {
    const notFound =
      canvasQuery.error instanceof ApiError && canvasQuery.error.status === 404;
    return (
      <div className="flex h-full items-center justify-center bg-editor">
        <EmptyState
          title={notFound ? 'canvas not found' : "couldn't load canvas"}
          description={
            notFound
              ? 'it may have been moved or deleted.'
              : 'check the server connection and try again.'
          }
          action={
            <button
              type="button"
              className="topaz-btn topaz-btn-primary"
              onClick={() => void canvasQuery.refetch()}
            >
              retry
            </button>
          }
        />
      </div>
    );
  }

  return (
    <CanvasWorkspace
      key={`${vault}\u0000${path}`}
      vault={vault}
      path={path}
      initialCanvas={canvasQuery.data}
      onOpenNote={onOpenNote}
      onStatusChange={onStatusChange}
    />
  );
}

interface CanvasWorkspaceProps {
  vault: string;
  path: string;
  initialCanvas: CanvasResponse;
  onOpenNote: (path: string) => void;
  onStatusChange?: (status: SaveStatus) => void;
}

function CanvasWorkspace({
  vault,
  path,
  initialCanvas,
  onOpenNote,
  onStatusChange,
}: CanvasWorkspaceProps) {
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement>(null);

  /* ---------------- document state ---------------- */
  const [doc, setDoc] = useState<CanvasDocument | null>(() => {
    try {
      return parseCanvasContent(initialCanvas.content);
    } catch {
      return null;
    }
  });
  const docRef = useRef<CanvasDocument | null>(doc);
  const loadError = useMemo(() => {
    if (doc !== null) return null;
    try {
      parseCanvasContent(initialCanvas.content);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'invalid canvas file';
    }
  }, [doc, initialCanvas.content]);

  /* ---------------- save plumbing ---------------- */
  const baseHashRef = useRef<string | null>(initialCanvas.hash);
  const savedContentRef = useRef(initialCanvas.content);
  const timerRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const savingPromiseRef = useRef<Promise<void> | null>(null);
  const conflictRef = useRef<{ current: CanvasResponse | null } | null>(null);
  const saveNowRef = useRef<(force?: boolean) => Promise<void>>(async () => {});

  const [status, setStatusState] = useState<SaveStatus>('saved');
  const setStatus = useCallback(
    (next: SaveStatus) => {
      setStatusState(next);
      onStatusChange?.(next);
    },
    [onStatusChange],
  );
  useEffect(() => {
    onStatusChange?.('saved');
  }, [onStatusChange]);

  const [conflict, setConflict] = useState<{ current: CanvasResponse | null } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  /* ---------------- size + viewport ---------------- */
  const [size, setSize] = useState({ width: 0, height: 0 });
  const sizeRef = useRef(size);
  useLayoutEffect(() => {
    sizeRef.current = size;
  }, [size]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () =>
      setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(element);
    }
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const [view, setView] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  }, [view]);
  const viewInitializedRef = useRef(false);
  const viewReadyRef = useRef(false);
  const viewSaveTimerRef = useRef<number | null>(null);

  const persistView = useCallback(
    (next: Viewport, immediate = false) => {
      if (!viewReadyRef.current) return;
      if (viewSaveTimerRef.current !== null) {
        window.clearTimeout(viewSaveTimerRef.current);
        viewSaveTimerRef.current = null;
      }
      if (immediate) {
        saveViewport(vault, path, next);
        return;
      }
      viewSaveTimerRef.current = window.setTimeout(() => {
        viewSaveTimerRef.current = null;
        saveViewport(vault, path, next);
      }, 150);
    },
    [path, vault],
  );

  const updateView = useCallback(
    (next: Viewport, immediate = false) => {
      viewRef.current = next;
      setView(next);
      persistView(next, immediate);
    },
    [persistView],
  );

  // Initial viewport: saved local viewport, else fit-all (or 100% centered).
  useEffect(() => {
    if (!doc || size.width === 0 || size.height === 0 || viewInitializedRef.current) {
      return;
    }
    viewInitializedRef.current = true;
    const saved = loadViewport(vault, path);
    const initial =
      saved ??
      (doc.nodes.length > 0
        ? fitView(doc.nodes, size.width, size.height, undefined, 1)
        : { x: size.width / 2, y: size.height / 2, zoom: 1 });
    viewRef.current = initial;
    setView(initial);
    viewReadyRef.current = true;
  }, [doc, path, size, vault]);

  /* ---------------- saving ---------------- */
  const scheduleSave = useCallback((delay = AUTOSAVE_DELAY_MS) => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void saveNowRef.current();
    }, delay);
  }, []);

  const saveNow = useCallback(
    async (force = false) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (conflictRef.current) return;
      const currentDoc = docRef.current;
      if (!currentDoc) return;
      const content = serializeCanvas(currentDoc);
      if (!force && content === savedContentRef.current) {
        setStatus('saved');
        return;
      }
      if (savingRef.current) {
        pendingRef.current = true;
        return;
      }
      savingRef.current = true;
      setSaveError(null);
      setStatus('saving');
      const operation = (async () => {
        try {
          const updated = await putCanvas(vault, {
            path,
            content,
            baseHash: baseHashRef.current,
          });
          baseHashRef.current = updated.hash;
          savedContentRef.current = updated.content;
          queryClient.setQueryData(['canvas', vault, path], updated);
          if (
            docRef.current &&
            serializeCanvas(docRef.current) !== savedContentRef.current
          ) {
            setStatus('dirty');
            scheduleSave();
          } else {
            setStatus('saved');
          }
        } catch (error) {
          const conflictPayload = canvasConflictFromError(error);
          if (conflictPayload) {
            conflictRef.current = conflictPayload;
            setConflict(conflictPayload);
            setStatus('conflict');
          } else {
            setStatus('error');
            setSaveError(error instanceof Error ? error.message : 'could not save canvas');
          }
        } finally {
          savingRef.current = false;
          savingPromiseRef.current = null;
          if (pendingRef.current && !conflictRef.current) {
            if (
              docRef.current &&
              serializeCanvas(docRef.current) !== savedContentRef.current
            ) {
              scheduleSave();
            } else {
              setStatus('saved');
            }
          }
          pendingRef.current = false;
        }
      })();
      savingPromiseRef.current = operation;
      await operation;
    },
    [path, queryClient, scheduleSave, setStatus, vault],
  );

  useEffect(() => {
    saveNowRef.current = saveNow;
  }, [saveNow]);

  const markDirty = useCallback(() => {
    if (conflictRef.current) {
      setStatus('conflict');
      return;
    }
    setStatus('dirty');
    scheduleSave();
  }, [scheduleSave, setStatus]);

  // Flush pending canvas changes when leaving the canvas (tab switch/close).
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (viewSaveTimerRef.current !== null) {
        window.clearTimeout(viewSaveTimerRef.current);
        viewSaveTimerRef.current = null;
        if (viewReadyRef.current) saveViewport(vault, path, viewRef.current);
      }
      if (conflictRef.current) return;
      const flush = async () => {
        if (savingPromiseRef.current) {
          try {
            await savingPromiseRef.current;
          } catch {
            // the in-flight save already reported its own error
          }
        }
        const currentDoc = docRef.current;
        if (!currentDoc) return;
        const content = serializeCanvas(currentDoc);
        if (content === savedContentRef.current) return;
        try {
          const updated = await putCanvas(vault, {
            path,
            content,
            baseHash: baseHashRef.current,
          });
          baseHashRef.current = updated.hash;
          savedContentRef.current = updated.content;
          queryClient.setQueryData(['canvas', vault, path], updated);
        } catch {
          // Best-effort flush; the next open will surface conflicts.
        }
      };
      void flush();
    };
  }, [path, queryClient, vault]);

  /* ---------------- selection + editing ---------------- */
  const [selection, setSelection] = useState<Selection | null>(null);
  const selectionRef = useRef<Selection | null>(null);
  const applySelection = useCallback((next: Selection | null) => {
    selectionRef.current = next;
    setSelection(next);
  }, []);

  const [editingNodeId, setEditingNodeIdState] = useState<string | null>(null);
  const editingNodeRef = useRef<string | null>(null);
  const setEditingNode = useCallback((id: string | null) => {
    editingNodeRef.current = id;
    setEditingNodeIdState(id);
  }, []);
  const editStartTextRef = useRef('');

  const [editingEdgeId, setEditingEdgeIdState] = useState<string | null>(null);
  const editingEdgeRef = useRef<string | null>(null);
  const setEditingEdge = useCallback((id: string | null) => {
    editingEdgeRef.current = id;
    setEditingEdgeIdState(id);
  }, []);

  const applyDoc = useCallback(
    (updater: (current: CanvasDocument) => CanvasDocument, shouldSave = false) => {
      const current = docRef.current;
      if (!current) return;
      const next = updater(current);
      docRef.current = next;
      setDoc(next);
      if (shouldSave) markDirty();
    },
    [markDirty],
  );

  /** New image cards wait for their first load to snap to natural dimensions. */
  const pendingNaturalImageRef = useRef<Set<string>>(new Set());
  /** Image cards whose aspect the user broke on purpose with Shift. */
  const freeResizedRef = useRef<Set<string>>(new Set());

  const handleNaturalSize = useCallback(
    (nodeId: string, naturalWidth: number, naturalHeight: number) => {
      if (
        !Number.isFinite(naturalWidth) ||
        !Number.isFinite(naturalHeight) ||
        naturalWidth <= 0 ||
        naturalHeight <= 0
      ) {
        return;
      }
      const current = docRef.current;
      if (!current) return;
      const node = current.nodes.find((item) => item.id === nodeId);
      if (!node || nodeKind(node) !== 'image') return;
      if (freeResizedRef.current.has(nodeId)) {
        pendingNaturalImageRef.current.delete(nodeId);
        return;
      }
      const naturalAspect = naturalWidth / naturalHeight;

      if (pendingNaturalImageRef.current.has(nodeId)) {
        pendingNaturalImageRef.current.delete(nodeId);
        let width = Math.max(1, Math.round(naturalWidth));
        let height = Math.max(1, Math.round(naturalHeight));
        const min = minSizeFor('image');
        if (width < min.width) {
          const scale = min.width / width;
          width = min.width;
          height = Math.max(1, Math.round(height * scale));
        }
        if (Math.round(node.width) === width && Math.round(node.height) === height) {
          return;
        }
        // Keep the card centered on where it was dropped while growing to the
        // picture's natural size.
        const nextX = Math.round(node.x - (width - node.width) / 2);
        const nextY = Math.round(node.y - (height - node.height) / 2);
        applyDoc(
          (doc) => ({
            ...doc,
            nodes: doc.nodes.map((item) =>
              item.id === nodeId ? { ...item, x: nextX, y: nextY, width, height } : item,
            ),
          }),
          true,
        );
        return;
      }

      const currentAspect = node.width / Math.max(1, node.height);
      if (Math.abs(currentAspect - naturalAspect) / naturalAspect < 0.01) return;
      const min = minSizeForNode(node);
      let width = Math.max(min.width, node.width);
      let height = Math.round(width / naturalAspect);
      if (height < min.height) {
        height = min.height;
        width = Math.round(height * naturalAspect);
      }
      applyDoc(
        (doc) => ({
          ...doc,
          nodes: doc.nodes.map((item) =>
            item.id === nodeId ? { ...item, width, height } : item,
          ),
        }),
        true,
      );
    },
    [applyDoc],
  );

  const updateNodeText = useCallback(
    (nodeId: string, text: string) => {
      applyDoc((current) => ({
        ...current,
        nodes: current.nodes.map((node) =>
          node.id === nodeId ? { ...node, text } : node,
        ),
      }));
    },
    [applyDoc],
  );

  const startEditNode = useCallback(
    (nodeId: string) => {
      const node = docRef.current?.nodes.find((item) => item.id === nodeId);
      if (!node) return;
      if (editingEdgeRef.current) {
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      editStartTextRef.current = node.text ?? '';
      applySelection({ kind: 'node', id: nodeId });
      setEditingNode(nodeId);
    },
    [applySelection, setEditingNode],
  );

  const commitTextEdit = useCallback(
    (nodeId: string) => {
      if (editingNodeRef.current !== nodeId) return;
      setEditingNode(null);
      const node = docRef.current?.nodes.find((item) => item.id === nodeId);
      if (node && (node.text ?? '') !== editStartTextRef.current) {
        markDirty();
      }
    },
    [markDirty, setEditingNode],
  );

  const commitEdgeLabel = useCallback(
    (edgeId: string, value: string) => {
      if (editingEdgeRef.current !== edgeId) return;
      setEditingEdge(null);
      const edge = docRef.current?.edges.find((item) => item.id === edgeId);
      if (!edge) return;
      const nextLabel = value.trim();
      if (nextLabel === (edge.label ?? '')) return;
      applyDoc((current) => ({
        ...current,
        edges: current.edges.map((item) => {
          if (item.id !== edgeId) return item;
          const next = { ...item };
          if (nextLabel === '') delete next.label;
          else next.label = nextLabel;
          return next;
        }),
      }), true);
    },
    [applyDoc, setEditingEdge],
  );

  const editEdge = useCallback(
    (edgeId: string) => {
      if (editingNodeRef.current) commitTextEdit(editingNodeRef.current);
      applySelection({ kind: 'edge', id: edgeId });
      setEditingEdge(edgeId);
    },
    [applySelection, commitTextEdit, setEditingEdge],
  );

  /* ---------------- mutations ---------------- */
  const viewportCenterWorld = useCallback((): Point => {
    const { width, height } = sizeRef.current;
    return screenToWorld({ x: width / 2, y: height / 2 }, viewRef.current);
  }, []);

  const spawnAt = useCallback(
    (
      kind: SpawnKind,
      worldPos: Point,
      payload: { text?: string; file?: string } = {},
      options: { edit?: boolean } = {},
    ) => {
      const current = docRef.current;
      if (!current) return;
      const { doc: nextDoc, node } = spawnCard(current, kind, worldPos, payload);
      if (kind === 'image') pendingNaturalImageRef.current.add(node.id);
      docRef.current = nextDoc;
      setDoc(nextDoc);
      markDirty();
      applySelection({ kind: 'node', id: node.id });
      const shouldEdit = options.edit ?? kind === 'text';
      if (shouldEdit && kind === 'text') {
        editStartTextRef.current = node.text ?? '';
        setEditingNode(node.id);
      }
    },
    [applySelection, markDirty, setEditingNode],
  );

  const removeNode = useCallback(
    (nodeId: string) => {
      pendingNaturalImageRef.current.delete(nodeId);
      freeResizedRef.current.delete(nodeId);
      applyDoc((current) => deleteNode(current, nodeId), true);
      if (selectionRef.current?.kind === 'node' && selectionRef.current.id === nodeId) {
        applySelection(null);
      }
      if (editingNodeRef.current === nodeId) setEditingNode(null);
      if (editingEdgeRef.current) {
        const stillExists = docRef.current?.edges.some(
          (edge) => edge.id === editingEdgeRef.current,
        );
        if (!stillExists) setEditingEdge(null);
      }
    },
    [applyDoc, applySelection, setEditingEdge, setEditingNode],
  );

  const removeEdge = useCallback(
    (edgeId: string) => {
      applyDoc((current) => deleteEdge(current, edgeId), true);
      if (selectionRef.current?.kind === 'edge' && selectionRef.current.id === edgeId) {
        applySelection(null);
      }
      if (editingEdgeRef.current === edgeId) setEditingEdge(null);
    },
    [applyDoc, applySelection, setEditingEdge],
  );

  const duplicateSelected = useCallback(() => {
    const currentSelection = selectionRef.current;
    if (!currentSelection || currentSelection.kind !== 'node') return;
    const currentDoc = docRef.current;
    if (!currentDoc) return;
    const result = duplicateNode(currentDoc, currentSelection.id);
    if (!result) return;
    docRef.current = result.doc;
    setDoc(result.doc);
    markDirty();
    applySelection({ kind: 'node', id: result.node.id });
  }, [applySelection, markDirty]);

  const nudgeNode = useCallback(
    (nodeId: string, key: string, shift: boolean) => {
      const step = shift ? 10 : 1;
      const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
      const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
      if (dx === 0 && dy === 0) return;
      applyDoc((current) => ({
        ...current,
        nodes: current.nodes.map((node) =>
          node.id === nodeId ? { ...node, x: node.x + dx, y: node.y + dy } : node,
        ),
      }), true);
    },
    [applyDoc],
  );

  const changeNodeColor = useCallback(
    (nodeId: string, color: string | undefined) => {
      applyDoc((current) => ({
        ...current,
        nodes: current.nodes.map((node) => {
          if (node.id !== nodeId) return node;
          const next = { ...node };
          if (color === undefined) delete next.color;
          else next.color = color;
          return next;
        }),
      }));
    },
    [applyDoc],
  );

  const commitNodeColor = useCallback(() => {
    markDirty();
  }, [markDirty]);

  const changeNodeFontSize = useCallback(
    (nodeId: string, size: number) => {
      const clamped = clampFontSize(size);
      applyDoc((current) => ({
        ...current,
        nodes: current.nodes.map((node) =>
          node.id === nodeId ? { ...node, fontSize: clamped } : node,
        ),
      }));
    },
    [applyDoc],
  );

  const commitNodeFontSize = useCallback(() => {
    markDirty();
  }, [markDirty]);

  /* ---------------- card interactions ---------------- */
  const selectNode = useCallback(
    (nodeId: string) => {
      if (editingNodeRef.current && editingNodeRef.current !== nodeId) {
        commitTextEdit(editingNodeRef.current);
      }
      if (editingEdgeRef.current) {
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      applySelection({ kind: 'node', id: nodeId });
    },
    [applySelection, commitTextEdit],
  );

  const startMove = useCallback(
    (node: CanvasNode, event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      if (editingNodeRef.current && editingNodeRef.current !== node.id) {
        commitTextEdit(editingNodeRef.current);
      }
      if (editingEdgeRef.current) {
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      applySelection({ kind: 'node', id: node.id });
      if (editingNodeRef.current === node.id) return;

      const startX = event.clientX;
      const startY = event.clientY;
      const originX = node.x;
      const originY = node.y;
      let moved = false;

      const onMove = (moveEvent: PointerEvent) => {
        const zoom = viewRef.current.zoom || 1;
        const dx = (moveEvent.clientX - startX) / zoom;
        const dy = (moveEvent.clientY - startY) / zoom;
        if (!moved && Math.hypot(dx, dy) * zoom < 3) return;
        moved = true;
        const x = Math.round(originX + dx);
        const y = Math.round(originY + dy);
        applyDoc((current) => ({
          ...current,
          nodes: current.nodes.map((item) =>
            item.id === node.id ? { ...item, x, y } : item,
          ),
        }));
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      const onUp = () => {
        cleanup();
        if (moved) markDirty();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [applyDoc, applySelection, commitTextEdit, markDirty],
  );

  const startResize = useCallback(
    (
      node: CanvasNode,
      direction: ResizeDirection,
      event: ReactPointerEvent<HTMLDivElement>,
    ) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      if (editingNodeRef.current && editingNodeRef.current !== node.id) {
        commitTextEdit(editingNodeRef.current);
      }
      applySelection({ kind: 'node', id: node.id });
      if (editingNodeRef.current === node.id) return;
      // A manual resize wins over the pending natural-size snap.
      pendingNaturalImageRef.current.delete(node.id);

      const startRect = {
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
      };
      const startX = event.clientX;
      const startY = event.clientY;
      const min = minSizeForNode(node);
      const aspect =
        nodeKind(node) === 'image'
          ? startRect.width / Math.max(1, startRect.height)
          : undefined;
      let moved = false;

      const onMove = (moveEvent: PointerEvent) => {
        const zoom = viewRef.current.zoom || 1;
        const dx = (moveEvent.clientX - startX) / zoom;
        const dy = (moveEvent.clientY - startY) / zoom;
        if (!moved && Math.hypot(dx, dy) * zoom < 2) return;
        moved = true;
        if (moveEvent.shiftKey && aspect !== undefined) {
          freeResizedRef.current.add(node.id);
        }
        const nextRect = resizeRect(
          startRect,
          direction,
          dx,
          dy,
          min.width,
          min.height,
          moveEvent.shiftKey ? undefined : aspect,
        );
        applyDoc((current) => ({
          ...current,
          nodes: current.nodes.map((item) =>
            item.id === node.id ? { ...item, ...nextRect } : item,
          ),
        }));
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      const onUp = () => {
        cleanup();
        if (moved) markDirty();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [applyDoc, applySelection, commitTextEdit, markDirty],
  );

  const [connectDrag, setConnectDrag] = useState<ConnectDraft | null>(null);
  const connectRef = useRef<ConnectDraft | null>(null);
  useLayoutEffect(() => {
    connectRef.current = connectDrag;
  }, [connectDrag]);

  const startConnect = useCallback(
    (node: CanvasNode, side: CanvasSide, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const toWorld = (clientX: number, clientY: number) =>
        screenToWorld(
          { x: clientX - rect.left, y: clientY - rect.top },
          viewRef.current,
        );
      const findTarget = (world: Point) => {
        const nodes = docRef.current?.nodes ?? [];
        for (let index = nodes.length - 1; index >= 0; index -= 1) {
          const candidate = nodes[index];
          if (nodeKind(candidate) === 'placeholder') continue;
          if (pointInRect(world, candidate)) {
            return { nodeId: candidate.id, side: nearestSide(candidate, world) };
          }
        }
        return null;
      };
      applySelection({ kind: 'node', id: node.id });
      const initialWorld = toWorld(event.clientX, event.clientY);
      const initialDraft: ConnectDraft = {
        fromNode: node.id,
        fromSide: side,
        to: initialWorld,
        target: findTarget(initialWorld),
      };
      connectRef.current = initialDraft;
      setConnectDrag(initialDraft);

      const onMove = (moveEvent: PointerEvent) => {
        const world = toWorld(moveEvent.clientX, moveEvent.clientY);
        const next: ConnectDraft = {
          fromNode: node.id,
          fromSide: side,
          to: world,
          target: findTarget(world),
        };
        connectRef.current = next;
        setConnectDrag(next);
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKeyDown);
      };
      const finish = (upEvent: PointerEvent | null) => {
        cleanup();
        connectRef.current = null;
        setConnectDrag(null);
        if (!upEvent) return;
        const world = toWorld(upEvent.clientX, upEvent.clientY);
        const target = findTarget(world);
        if (!target) return;
        if (target.nodeId === node.id && target.side === side) return;
        const current = docRef.current;
        if (!current) return;
        const result = connectNodes(
          current,
          node.id,
          side,
          target.nodeId,
          target.side,
        );
        if (!result) return;
        docRef.current = result.doc;
        setDoc(result.doc);
        markDirty();
        applySelection({ kind: 'edge', id: result.edge.id });
      };
      const onUp = (upEvent: PointerEvent) => finish(upEvent);
      const onCancel = () => finish(null);
      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault();
          finish(null);
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKeyDown);
    },
    [applySelection, markDirty],
  );

  /** Keyboard fallback for connectors: connect a side to the nearest card in that direction. */
  const connectByKeyboard = useCallback(
    (node: CanvasNode, side: CanvasSide) => {
      if (editingNodeRef.current) commitTextEdit(editingNodeRef.current);
      const current = docRef.current;
      if (!current) return;
      const source = current.nodes.find((item) => item.id === node.id);
      if (!source) return;
      const sourceCenter = {
        x: source.x + source.width / 2,
        y: source.y + source.height / 2,
      };
      const anchor = {
        top: { x: sourceCenter.x, y: source.y },
        right: { x: source.x + source.width, y: sourceCenter.y },
        bottom: { x: sourceCenter.x, y: source.y + source.height },
        left: { x: source.x, y: sourceCenter.y },
      }[side];
      const inDirection = (candidate: CanvasNode): boolean => {
        const cx = candidate.x + candidate.width / 2;
        const cy = candidate.y + candidate.height / 2;
        switch (side) {
          case 'right':
            return cx > sourceCenter.x;
          case 'left':
            return cx < sourceCenter.x;
          case 'top':
            return cy < sourceCenter.y;
          case 'bottom':
            return cy > sourceCenter.y;
        }
      };
      const candidates = current.nodes.filter(
        (candidate) =>
          candidate.id !== node.id &&
          nodeKind(candidate) !== 'placeholder' &&
          inDirection(candidate),
      );
      if (candidates.length === 0) {
        setActionError('no card to connect to in that direction');
        return;
      }
      let best = candidates[0];
      let bestDistance = Infinity;
      for (const candidate of candidates) {
        const cx = candidate.x + candidate.width / 2;
        const cy = candidate.y + candidate.height / 2;
        const distance = Math.hypot(cx - anchor.x, cy - anchor.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = candidate;
        }
      }
      const targetSide = nearestSide(best, anchor);
      const result = connectNodes(current, node.id, side, best.id, targetSide);
      if (!result) return;
      docRef.current = result.doc;
      setDoc(result.doc);
      markDirty();
      applySelection({ kind: 'edge', id: result.edge.id });
      setActionError(null);
    },
    [applySelection, commitTextEdit, markDirty],
  );

  /* ---------------- pan / zoom background ---------------- */
  const panRef = useRef<PanState | null>(null);
  const [panning, setPanning] = useState(false);

  const isOverlayTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest(
        '.topaz-canvas-card, .topaz-canvas-edge-hit, .topaz-canvas-edge-label, .topaz-canvas-edge-label-input, .topaz-canvas-card-toolbar, .topaz-canvas-color-popover, .topaz-canvas-rail, .topaz-canvas-toolbar, .topaz-canvas-picker, .topaz-canvas-banner, .topaz-canvas-toast',
      ),
    );
  };

  const handleBackgroundPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (isOverlayTarget(event.target)) return;
    if (editingNodeRef.current) commitTextEdit(editingNodeRef.current);
    if (editingEdgeRef.current) {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      viewX: viewRef.current.x,
      viewY: viewRef.current.y,
      moved: false,
    };
    setPanning(true);
  };

  const handleBackgroundPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (!pan.moved && Math.hypot(dx, dy) < 3) return;
    pan.moved = true;
    updateView({ ...viewRef.current, x: pan.viewX + dx, y: pan.viewY + dy });
  };

  const finishPan = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panRef.current = null;
    setPanning(false);
    if (cancelled) return;
    if (!pan.moved) {
      applySelection(null);
    } else {
      persistView(viewRef.current, true);
    }
  };

  const handleBackgroundDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (isOverlayTarget(event.target)) return;
    if (editingNodeRef.current) return;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const world = screenToWorld(
      { x: event.clientX - rect.left, y: event.clientY - rect.top },
      viewRef.current,
    );
    spawnAt('text', world);
  };

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          '.topaz-canvas-picker, .topaz-canvas-card-toolbar, .topaz-canvas-color-popover, .topaz-canvas-font-popover, .topaz-canvas-banner',
        )
      ) {
        return;
      }
      // Let long note/text cards scroll natively instead of zooming the canvas.
      if (target instanceof Element) {
        const scrollable = target.closest<HTMLElement>(
          '.topaz-canvas-note-body, .topaz-canvas-text-body, .topaz-canvas-text-editor',
        );
        if (
          scrollable &&
          scrollable.scrollHeight > scrollable.clientHeight + 1
        ) {
          return;
        }
      }
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.008 : 0.0015));
      const nextZoom = clampZoom(viewRef.current.zoom * factor);
      const next = zoomAtPoint(viewRef.current, point, nextZoom);
      if (next !== viewRef.current) updateView(next);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [updateView]);

  /* ---------------- spawn from toolbar / picker / drop / paste ---------------- */
  const [picker, setPicker] = useState<PickerState | null>(null);
  const pickerRef = useRef<PickerState | null>(null);
  useLayoutEffect(() => {
    pickerRef.current = picker;
  }, [picker]);
  const [pickerHover, setPickerHover] = useState<string | null>(null);
  const pickerHoverRef = useRef<string | null>(null);
  const suppressClickRef = useRef<SpawnKind | null>(null);
  const [spawnGhost, setSpawnGhost] = useState<Point | null>(null);

  const closePicker = useCallback(() => {
    setPicker(null);
    pickerHoverRef.current = null;
    setPickerHover(null);
  }, []);

  const handlePickerPick = useCallback(
    (file: string) => {
      const currentPicker = pickerRef.current;
      if (!currentPicker) return;
      const kind = currentPicker.kind;
      closePicker();
      spawnAt(kind, viewportCenterWorld(), { file });
    },
    [closePicker, spawnAt, viewportCenterWorld],
  );

  const textGhostOrigin = useCallback((world: Point): Point => {
    const textSize = CARD_DEFAULT_SIZES.text;
    return snapToGrid(
      { x: world.x - textSize.width / 2, y: world.y - textSize.height / 2 },
      CANVAS_GRID_SIZE,
    );
  }, []);

  const startToolbarPress = useCallback(
    (kind: SpawnKind, event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      const container = containerRef.current;
      if (!container) return;
      const containerRect = container.getBoundingClientRect();
      const toWorld = (clientX: number, clientY: number) =>
        screenToWorld(
          { x: clientX - containerRect.left, y: clientY - containerRect.top },
          viewRef.current,
        );
      const insideCanvas = (clientX: number, clientY: number) =>
        clientX >= containerRect.left &&
        clientX <= containerRect.right &&
        clientY >= containerRect.top &&
        clientY <= containerRect.bottom;

      const startX = event.clientX;
      const startY = event.clientY;
      let dragging = false;

      const updatePickerHover = (clientX: number, clientY: number) => {
        const element = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
        const item = element?.closest<HTMLElement>('[data-canvas-pick-path]');
        const next = item?.dataset.canvasPickPath ?? null;
        if (next !== pickerHoverRef.current) {
          pickerHoverRef.current = next;
          setPickerHover(next);
        }
      };

      const onMove = (moveEvent: PointerEvent) => {
        if (!dragging) {
          if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) <= 5) {
            return;
          }
          dragging = true;
          if (editingNodeRef.current) commitTextEdit(editingNodeRef.current);
          if (kind === 'text') {
            const world = toWorld(moveEvent.clientX, moveEvent.clientY);
            setSpawnGhost(
              insideCanvas(moveEvent.clientX, moveEvent.clientY)
                ? textGhostOrigin(world)
                : null,
            );
          } else {
            const anchor = { x: moveEvent.clientX, y: moveEvent.clientY };
            setPicker({ kind, mode: 'anchored', anchor });
            pickerRef.current = { kind, mode: 'anchored', anchor };
            pickerHoverRef.current = null;
            setPickerHover(null);
          }
        }
        if (kind === 'text') {
          const world = toWorld(moveEvent.clientX, moveEvent.clientY);
          setSpawnGhost(
            insideCanvas(moveEvent.clientX, moveEvent.clientY)
              ? textGhostOrigin(world)
              : null,
          );
        } else {
          updatePickerHover(moveEvent.clientX, moveEvent.clientY);
        }
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };

      const onUp = (upEvent: PointerEvent) => {
        cleanup();
        if (!dragging) return;
        suppressClickRef.current = kind;
        window.setTimeout(() => {
          if (suppressClickRef.current === kind) suppressClickRef.current = null;
        }, 0);
        if (kind === 'text') {
          const world = toWorld(upEvent.clientX, upEvent.clientY);
          const ghost = textGhostOrigin(world);
          setSpawnGhost(null);
          if (insideCanvas(upEvent.clientX, upEvent.clientY)) {
            spawnAt('text', {
              x: ghost.x + CARD_DEFAULT_SIZES.text.width / 2,
              y: ghost.y + CARD_DEFAULT_SIZES.text.height / 2,
            });
          }
          return;
        }
        const element = document.elementFromPoint(
          upEvent.clientX,
          upEvent.clientY,
        ) as HTMLElement | null;
        const insidePicker = Boolean(element?.closest('.topaz-canvas-picker'));
        const item = element?.closest<HTMLElement>('[data-canvas-pick-path]');
        const picked = item?.dataset.canvasPickPath ?? pickerHoverRef.current;
        closePicker();
        if (!insidePicker || !picked) return;
        if (!insideCanvas(upEvent.clientX, upEvent.clientY)) return;
        spawnAt(kind, toWorld(upEvent.clientX, upEvent.clientY), { file: picked });
      };

      const onCancel = () => {
        cleanup();
        setSpawnGhost(null);
        closePicker();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [closePicker, commitTextEdit, spawnAt, textGhostOrigin],
  );

  const handleToolbarClick = useCallback(
    (kind: SpawnKind) => {
      if (suppressClickRef.current === kind) {
        suppressClickRef.current = null;
        return;
      }
      if (editingNodeRef.current) commitTextEdit(editingNodeRef.current);
      if (editingEdgeRef.current) {
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      if (kind === 'text') {
        spawnAt('text', viewportCenterWorld());
      } else {
        setPicker({ kind, mode: 'modal' });
      }
    },
    [commitTextEdit, spawnAt, viewportCenterWorld],
  );

  const handlePasteImage = useCallback(
    async (file: File) => {
      const extension = imageExtensionFor(file);
      const stamp = Date.now();
      for (let index = 1; index <= 20; index += 1) {
        const candidate =
          index === 1
            ? `attachments/pasted-${stamp}.${extension}`
            : `attachments/pasted-${stamp}-${index}.${extension}`;
        try {
          const saved = await uploadAttachment(vault, candidate, file);
          invalidateVaultFiles(queryClient, vault);
          spawnAt('image', viewportCenterWorld(), { file: saved.path });
          return;
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) continue;
          setActionError(fileOperationErrorMessage(error, 'could not paste picture'));
          return;
        }
      }
      setActionError('could not find a free name for the pasted picture');
    },
    [queryClient, spawnAt, vault, viewportCenterWorld],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (pickerRef.current || editingNodeRef.current || editingEdgeRef.current) return;
      const data = event.clipboardData;
      if (!data) return;
      const imageItem = Array.from(data.items ?? []).find(
        (item) => item.kind === 'file' && item.type.startsWith('image/'),
      );
      if (imageItem) {
        const file = imageItem.getAsFile();
        if (!file) return;
        event.preventDefault();
        void handlePasteImage(file);
        return;
      }
      const text = data.getData('text/plain');
      if (text) {
        event.preventDefault();
        spawnAt('text', viewportCenterWorld(), { text }, { edit: false });
      }
    },
    [handlePasteImage, spawnAt, viewportCenterWorld],
  );

  useEffect(() => {
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handlePaste]);

  const [dropActive, setDropActive] = useState(false);

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    const types = event.dataTransfer?.types;
    if (!types) return;
    const list = Array.from(types);
    if (list.includes('Files') || list.includes('application/x-topaz-path')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = list.includes('Files') ? 'copy' : 'move';
      setDropActive(true);
    }
  };

  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropActive(false);
  };

  const handleDrop = useCallback(
    async (event: ReactDragEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      setDropActive(false);
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const world = screenToWorld(
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
        viewRef.current,
      );
      const dataTransfer = event.dataTransfer;
      const internalPath = dataTransfer.getData('application/x-topaz-path');
      if (internalPath) {
        if (internalPath.toLowerCase().endsWith('.md')) {
          spawnAt('note', world, { file: internalPath });
        } else if (isImagePath(internalPath)) {
          spawnAt('image', world, { file: internalPath });
        }
        return;
      }
      try {
        const dropped = await collectDroppedFiles(dataTransfer);
        if (dropped.length === 0) return;
        const result = await uploadDroppedFiles(vault, '', dropped);
        if (result.added.length > 0) {
          invalidateVaultFiles(queryClient, vault);
          result.added.forEach((file, index) => {
            const position = { x: world.x + index * 24, y: world.y + index * 24 };
            if (file.toLowerCase().endsWith('.md')) {
              spawnAt('note', position, { file });
            } else if (isImagePath(file)) {
              spawnAt('image', position, { file });
            }
          });
        }
        if (result.failures.length > 0) {
          setActionError(result.failures.join(' · '));
        }
      } catch (error) {
        setActionError(fileOperationErrorMessage(error, 'could not add dropped files'));
      }
    },
    [queryClient, spawnAt, vault],
  );

  useEffect(() => {
    if (!actionError) return;
    const timer = window.setTimeout(() => setActionError(null), 4000);
    return () => window.clearTimeout(timer);
  }, [actionError]);

  /* ---------------- keyboard ---------------- */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        target?.closest?.(
          '.topaz-canvas-card-toolbar, .topaz-canvas-color-popover, .topaz-canvas-rail, .topaz-canvas-toolbar, .topaz-canvas-banner',
        )
      ) {
        return;
      }
      if (pickerRef.current) return;
      if (event.key === 'Escape') {
        if (editingNodeRef.current) {
          commitTextEdit(editingNodeRef.current);
          return;
        }
        if (editingEdgeRef.current) {
          (document.activeElement as HTMLElement | null)?.blur?.();
          return;
        }
        if (connectRef.current) return;
        if (selectionRef.current) {
          applySelection(null);
        }
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        const currentSelection = selectionRef.current;
        if (!currentSelection) return;
        event.preventDefault();
        if (currentSelection.kind === 'node') removeNode(currentSelection.id);
        else removeEdge(currentSelection.id);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === 'd') {
          event.preventDefault();
          duplicateSelected();
        } else if (key === 's') {
          event.preventDefault();
          void saveNowRef.current(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applySelection, commitTextEdit, duplicateSelected, removeEdge, removeNode]);

  /* ---------------- file list for link resolution ---------------- */
  const allFilesQuery = useQuery({
    queryKey: ['all-notes', vault],
    queryFn: () => collectVaultFiles(vault),
    staleTime: 10_000,
    retry: false,
  });
  const resolveLink = useCallback(
    (target: string) => resolveVaultLink(target, allFilesQuery.data ?? []),
    [allFilesQuery.data],
  );

  /* ---------------- zoom actions ---------------- */
  const zoomBy = useCallback(
    (factor: number) => {
      const { width, height } = sizeRef.current;
      const next = zoomAtPoint(
        viewRef.current,
        { x: width / 2, y: height / 2 },
        clampZoom(viewRef.current.zoom * factor),
      );
      updateView(next);
    },
    [updateView],
  );

  const zoomTo = useCallback(
    (zoom: number) => {
      const { width, height } = sizeRef.current;
      updateView(
        zoomAtPoint(
          viewRef.current,
          { x: width / 2, y: height / 2 },
          clampZoom(zoom),
        ),
      );
    },
    [updateView],
  );

  const fitToCards = useCallback(() => {
    const currentDoc = docRef.current;
    const { width, height } = sizeRef.current;
    if (!currentDoc || width === 0 || height === 0) return;
    updateView(fitView(currentDoc.nodes, width, height, undefined, 1), true);
  }, [updateView]);

  /* ---------------- conflict actions ---------------- */
  const handleKeepMine = useCallback(() => {
    const currentConflict = conflictRef.current;
    if (!currentConflict) return;
    conflictRef.current = null;
    setConflict(null);
    baseHashRef.current = currentConflict.current?.hash ?? null;
    setSaveError(null);
    setStatus('dirty');
    void saveNowRef.current(true);
  }, [setStatus]);

  const handleReloadTheirs = useCallback(() => {
    const currentConflict = conflictRef.current;
    if (!currentConflict) return;
    conflictRef.current = null;
    setConflict(null);
    const disk = currentConflict.current;
    if (!disk) {
      setSaveError('this canvas was removed on disk');
      setStatus('error');
      return;
    }
    try {
      const parsed = parseCanvasContent(disk.content);
      docRef.current = parsed;
      setDoc(parsed);
      baseHashRef.current = disk.hash;
      savedContentRef.current = disk.content;
      queryClient.setQueryData(['canvas', vault, path], disk);
      pendingNaturalImageRef.current.clear();
      freeResizedRef.current.clear();
      applySelection(null);
      setEditingNode(null);
      setEditingEdge(null);
      setSaveError(null);
      setStatus('saved');
    } catch {
      setSaveError('could not read the canvas on disk');
      setStatus('error');
    }
  }, [applySelection, path, queryClient, setEditingEdge, setEditingNode, setStatus, vault]);

  /* ---------------- derived render data ---------------- */
  const nodesById = useMemo(
    () => new Map((doc?.nodes ?? []).map((node) => [node.id, node])),
    [doc?.nodes],
  );

  const selectedNode = useMemo(() => {
    if (!doc || !selection || selection.kind !== 'node') return null;
    return doc.nodes.find((node) => node.id === selection.id) ?? null;
  }, [doc, selection]);

  const toolbarPosition = useMemo(() => {
    if (!selectedNode || editingNodeId === selectedNode.id) return null;
    const { width, height } = size;
    const centerX = view.x + (selectedNode.x + selectedNode.width / 2) * view.zoom;
    const topY = view.y + selectedNode.y * view.zoom;
    const bottomY = view.y + (selectedNode.y + selectedNode.height) * view.zoom;
    if (
      width > 0 &&
      height > 0 &&
      (topY > height + 20 || bottomY < -20 || centerX < -40 || centerX > width + 40)
    ) {
      return null;
    }
    const below = topY < 58;
    return {
      left:
        width > 0
          ? Math.min(Math.max(centerX, 96), Math.max(96, width - 96))
          : centerX,
      top: below ? bottomY + 12 : topY - 58,
    };
  }, [editingNodeId, selectedNode, size, view]);

  /* ---------------- render ---------------- */
  if (loadError) {
    return (
      <div className="flex h-full items-center justify-center bg-editor">
        <EmptyState title="couldn't open canvas" description={loadError} />
      </div>
    );
  }

  if (!doc) {
    return (
      <div
        role="status"
        className="flex h-full items-center justify-center bg-editor text-[12px] text-muted"
      >
        loading canvas…
      </div>
    );
  }

  const selectedNodeKind = selectedNode ? nodeKind(selectedNode) : null;
  const gridSize = CANVAS_GRID_SIZE * view.zoom;

  return (
    <div
      ref={containerRef}
      className="topaz-canvas-view"
      data-testid="canvas-view"
      data-status={status}
      data-panning={panning ? 'true' : 'false'}
      data-drop-active={dropActive ? 'true' : 'false'}
      tabIndex={-1}
      style={{
        backgroundSize: `${gridSize}px ${gridSize}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handleBackgroundPointerMove}
      onPointerUp={(event) => finishPan(event)}
      onPointerCancel={(event) => finishPan(event, true)}
      onDoubleClick={handleBackgroundDoubleClick}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(event) => void handleDrop(event)}
    >
      <div
        className="topaz-canvas-world"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
        }}
      >
        <CanvasEdges
          nodesById={nodesById}
          edges={doc.edges}
          selectedEdgeId={selection?.kind === 'edge' ? selection.id : null}
          editingEdgeId={editingEdgeId}
          connectDraft={connectDrag}
          onSelectEdge={(edgeId) => applySelection({ kind: 'edge', id: edgeId })}
          onEditEdge={editEdge}
          onCommitLabel={commitEdgeLabel}
        />
        {doc.nodes.map((node) => (
          <CanvasCard
            key={node.id}
            vault={vault}
            node={node}
            selected={selection?.kind === 'node' && selection.id === node.id}
            editing={editingNodeId === node.id}
            connecting={connectDrag !== null}
            connectTargetSide={
              connectDrag?.target?.nodeId === node.id ? connectDrag.target.side : null
            }
            resolveLink={resolveLink}
            onOpenNote={onOpenNote}
            onSelect={() => selectNode(node.id)}
            onStartMove={(event) => startMove(node, event)}
            onStartResize={(direction, event) => startResize(node, direction, event)}
            onStartConnect={(side, event) => startConnect(node, side, event)}
            onKeyboardConnect={(side) => connectByKeyboard(node, side)}
            onStartEdit={() => startEditNode(node.id)}
            onChangeText={(text) => updateNodeText(node.id, text)}
            onCommitEdit={() => commitTextEdit(node.id)}
            onNudge={(key, shift) => nudgeNode(node.id, key, shift)}
            onNaturalSize={handleNaturalSize}
          />
        ))}
        {spawnGhost ? (
          <div
            className="topaz-canvas-spawn-ghost"
            style={{
              left: `${spawnGhost.x}px`,
              top: `${spawnGhost.y}px`,
              width: `${CARD_DEFAULT_SIZES.text.width}px`,
              height: `${CARD_DEFAULT_SIZES.text.height}px`,
            }}
          />
        ) : null}
      </div>

      {doc.nodes.length === 0 ? (
        <div className="topaz-canvas-empty">
          <EmptyState
            title="this canvas is empty"
            description="add a card from the toolbar below, drop a note or picture, or double-click the canvas."
          />
        </div>
      ) : null}

      {selectedNode && toolbarPosition && !editingNodeId ? (
        <CardToolbar
          key={selectedNode.id}
          node={selectedNode}
          left={toolbarPosition.left}
          top={toolbarPosition.top}
          onOpen={
            (selectedNodeKind === 'note' || selectedNodeKind === 'image') &&
            selectedNode.file
              ? () => onOpenNote(selectedNode.file as string)
              : undefined
          }
          onEdit={
            selectedNodeKind === 'text'
              ? () => startEditNode(selectedNode.id)
              : undefined
          }
          onDelete={() => removeNode(selectedNode.id)}
          onChangeColor={(color) => changeNodeColor(selectedNode.id, color)}
          onCommitColor={commitNodeColor}
          onChangeFontSize={(sizeValue) => changeNodeFontSize(selectedNode.id, sizeValue)}
          onCommitFontSize={commitNodeFontSize}
        />
      ) : null}

      <div
        className="topaz-canvas-rail"
        role="toolbar"
        aria-label="canvas zoom"
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <div className="topaz-canvas-rail-group">
          <button
            type="button"
            className="topaz-canvas-rail-btn"
            aria-label="zoom in"
            title="zoom in"
            onClick={() => zoomBy(1.2)}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="topaz-canvas-rail-btn"
            aria-label="zoom out"
            title="zoom out"
            onClick={() => zoomBy(1 / 1.2)}
          >
            <Minus size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="topaz-canvas-rail-btn"
            aria-label="zoom to 100%"
            title="zoom to 100%"
            onClick={() => zoomTo(1)}
          >
            <RotateCcw size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="topaz-canvas-rail-btn"
            aria-label="fit to canvas"
            title="fit to canvas"
            onClick={fitToCards}
          >
            <Maximize size={15} aria-hidden="true" />
          </button>
        </div>
        <div className="topaz-canvas-zoom-readout" data-testid="canvas-zoom">
          {Math.round(view.zoom * 100)}%
        </div>
      </div>

      <div
        className="topaz-canvas-toolbar"
        role="toolbar"
        aria-label="add cards"
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="topaz-canvas-add-btn"
          aria-label="add text card"
          title="text card (drag to place)"
          onClick={() => handleToolbarClick('text')}
          onPointerDown={(event) => startToolbarPress('text', event)}
        >
          <SquarePen size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="topaz-canvas-add-btn"
          aria-label="add note card"
          title="note card (drag to place)"
          onClick={() => handleToolbarClick('note')}
          onPointerDown={(event) => startToolbarPress('note', event)}
        >
          <FileText size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="topaz-canvas-add-btn"
          aria-label="add picture card"
          title="picture card (drag to place)"
          onClick={() => handleToolbarClick('image')}
          onPointerDown={(event) => startToolbarPress('image', event)}
        >
          <ImageIcon size={18} aria-hidden="true" />
        </button>
      </div>

      {picker ? (
        <CanvasPicker
          vault={vault}
          kind={picker.kind}
          mode={picker.mode}
          anchor={picker.mode === 'anchored' ? picker.anchor : undefined}
          hoveredPath={picker.mode === 'anchored' ? pickerHover : null}
          onPick={
            picker.mode === 'modal'
              ? (file) => handlePickerPick(file)
              : () => undefined
          }
          onClose={closePicker}
        />
      ) : null}

      {conflict ? (
        <div role="alert" className="topaz-canvas-banner">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-primary">
              this canvas changed on disk
            </p>
            <p className="text-[12px] text-secondary">
              pick which version to keep before saving again.
            </p>
          </div>
          <div className="flex flex-none items-center gap-2">
            <button
              type="button"
              className="topaz-btn topaz-btn-primary"
              onClick={handleKeepMine}
            >
              keep mine
            </button>
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost"
              onClick={handleReloadTheirs}
            >
              {conflict.current ? 'reload theirs' : 'close canvas'}
            </button>
          </div>
        </div>
      ) : null}

      {saveError && !conflict ? (
        <div role="alert" className="topaz-canvas-banner topaz-canvas-banner-error">
          <span className="min-w-0 flex-1 truncate">
            couldn't save your changes — {saveError}
          </span>
          <button
            type="button"
            className="topaz-btn topaz-btn-ghost h-6"
            onClick={() => void saveNowRef.current(true)}
          >
            retry
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div role="status" className="topaz-canvas-toast">
          {actionError}
          <button
            type="button"
            className="ml-2 text-muted hover:text-primary"
            aria-label="dismiss message"
            onClick={() => setActionError(null)}
          >
            ×
          </button>
        </div>
      ) : null}
    </div>
  );
}
