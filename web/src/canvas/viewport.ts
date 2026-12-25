import type { Viewport } from './geometry';
import { clampZoom } from './geometry';

const PREFIX = 'topaz-canvas-viewport';
const MAX_ENTRIES = 100;

function storageKey(vault: string, path: string): string {
  return `${PREFIX}:${vault}:${path}`;
}

function isValidViewport(value: unknown): value is Viewport {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.x === 'number' &&
    Number.isFinite(record.x) &&
    typeof record.y === 'number' &&
    Number.isFinite(record.y) &&
    typeof record.zoom === 'number' &&
    Number.isFinite(record.zoom)
  );
}

/** Per-client viewport persistence keyed by vault + canvas path. */
export function loadViewport(vault: string, path: string): Viewport | null {
  try {
    const raw = localStorage.getItem(storageKey(vault, path));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidViewport(parsed)) return null;
    return { x: parsed.x, y: parsed.y, zoom: clampZoom(parsed.zoom) };
  } catch {
    return null;
  }
}

export function saveViewport(vault: string, path: string, view: Viewport): void {
  try {
    const key = storageKey(vault, path);
    localStorage.setItem(
      key,
      JSON.stringify({ x: Math.round(view.x), y: Math.round(view.y), zoom: view.zoom }),
    );
    // Best-effort pruning so the viewport cache never grows unbounded.
    if (localStorage.length > MAX_ENTRIES) {
      const keys: string[] = [];
      for (let index = 0; index < localStorage.length; index += 1) {
        const candidate = localStorage.key(index);
        if (candidate?.startsWith(PREFIX)) keys.push(candidate);
      }
      for (const candidate of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) {
        localStorage.removeItem(candidate);
      }
    }
  } catch {
    // storage unavailable (private mode): viewport just isn't persisted
  }
}
