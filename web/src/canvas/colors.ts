export interface CanvasColorPreset {
  key: string;
  label: string;
  hex: string;
}

/**
 * Six muted presets tuned for `--bg-surface` (docs/DESIGN.md canvas section).
 * These hexes are canvas-file *data* (Obsidian-compatible), not UI tokens.
 */
export const CANVAS_COLOR_PRESETS: readonly CanvasColorPreset[] = [
  { key: '1', label: 'brick red', hex: '#bf5a4e' },
  { key: '2', label: 'ochre orange', hex: '#c47f42' },
  { key: '3', label: 'topaz gold', hex: '#cf9a3d' },
  { key: '4', label: 'sage green', hex: '#7a9a5b' },
  { key: '5', label: 'slate blue', hex: '#6490b4' },
  { key: '6', label: 'muted violet', hex: '#8d76a8' },
];

const PRESET_BY_KEY = new Map(CANVAS_COLOR_PRESETS.map((preset) => [preset.key, preset]));

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function presetForColor(color: string | undefined | null): CanvasColorPreset | null {
  if (!color) return null;
  return PRESET_BY_KEY.get(color) ?? null;
}

/**
 * Resolve a stored canvas color (preset key `1`–`6` or a hex string) to a CSS
 * color, or null when unset. Foreign non-color values are preserved in the
 * file but not applied visually.
 */
export function resolveCanvasColor(color: string | undefined | null): string | null {
  if (!color) return null;
  const preset = PRESET_BY_KEY.get(color);
  if (preset) return preset.hex;
  if (HEX_COLOR.test(color)) return color;
  return null;
}
