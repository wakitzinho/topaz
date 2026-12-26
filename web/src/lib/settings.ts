export type StartupMode = 'last-opened' | 'new-note' | 'vault-picker';
export type DeleteMode = 'trash' | 'permanent';

export interface CustomFont {
  family: string;
  file: string;
}

export interface VaultSettings {
  appearance: {
    accent: string;
    fontFamily: string;
    fontSize: number;
    showMiniSidebar: boolean;
  };
  editor: {
    inlineTitle: boolean;
    spellcheck: boolean;
    readableLineLength: boolean;
  };
  files: {
    startup: StartupMode;
    focusNewTabs: boolean;
    updateLinks: boolean;
    confirmBeforeDelete: boolean;
    deleteMode: DeleteMode;
  };
  customFonts: CustomFont[];
}

export const DEFAULT_ACCENT = '#e8a33d';
export const DEFAULT_FONT_FAMILY = 'Inter';
export const DEFAULT_FONT_SIZE = 16;
export const FONT_SIZE_MIN = 12;
export const FONT_SIZE_MAX = 24;

export interface FontPreset {
  family: string;
  stack: string;
  label: string;
}

/** Fonts bundled with the app via @fontsource (see styles/index.css imports). */
export const FONT_PRESETS: FontPreset[] = [
  { family: 'Inter', stack: '"Inter", system-ui, sans-serif', label: 'Inter' },
  { family: 'Roboto', stack: '"Roboto", system-ui, sans-serif', label: 'Roboto' },
  { family: 'Open Sans', stack: '"Open Sans", system-ui, sans-serif', label: 'Open Sans' },
  {
    family: 'Source Serif 4',
    stack: '"Source Serif 4", Georgia, serif',
    label: 'Source Serif 4',
  },
  {
    family: 'JetBrains Mono',
    stack: '"JetBrains Mono", ui-monospace, monospace',
    label: 'JetBrains Mono',
  },
];

export const DEFAULT_SETTINGS: VaultSettings = {
  appearance: {
    accent: DEFAULT_ACCENT,
    fontFamily: DEFAULT_FONT_FAMILY,
    fontSize: DEFAULT_FONT_SIZE,
    showMiniSidebar: true,
  },
  editor: {
    inlineTitle: true,
    spellcheck: true,
    readableLineLength: true,
  },
  files: {
    startup: 'vault-picker',
    focusNewTabs: true,
    updateLinks: true,
    confirmBeforeDelete: true,
    deleteMode: 'trash',
  },
  customFonts: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Merge untrusted/partial server JSON onto the defaults. */
export function normalizeSettings(input: unknown): VaultSettings {
  const raw = isRecord(input) ? input : {};
  const appearance = isRecord(raw.appearance) ? raw.appearance : {};
  const editor = isRecord(raw.editor) ? raw.editor : {};
  const files = isRecord(raw.files) ? raw.files : {};

  const accent =
    typeof appearance.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(appearance.accent)
      ? appearance.accent.toLowerCase()
      : DEFAULT_ACCENT;
  const fontFamily =
    typeof appearance.fontFamily === 'string' && appearance.fontFamily.trim()
      ? appearance.fontFamily
      : DEFAULT_FONT_FAMILY;
  const rawSize = typeof appearance.fontSize === 'number' ? appearance.fontSize : DEFAULT_FONT_SIZE;
  const fontSize = Math.min(
    FONT_SIZE_MAX,
    Math.max(FONT_SIZE_MIN, Math.round(rawSize) || DEFAULT_FONT_SIZE),
  );

  const customFonts: CustomFont[] = Array.isArray(raw.customFonts)
    ? raw.customFonts.flatMap((font) => {
        if (!isRecord(font)) return [];
        if (typeof font.family !== 'string' || typeof font.file !== 'string') return [];
        if (!font.family.trim() || !font.file.trim() || font.file.includes('/')) return [];
        return [{ family: font.family, file: font.file }];
      })
    : [];

  return {
    appearance: {
      accent,
      fontFamily,
      fontSize,
      showMiniSidebar: appearance.showMiniSidebar !== false,
    },
    editor: {
      inlineTitle: editor.inlineTitle !== false,
      spellcheck: editor.spellcheck !== false,
      readableLineLength: editor.readableLineLength !== false,
    },
    files: {
      startup:
        files.startup === 'last-opened' || files.startup === 'new-note'
          ? files.startup
          : 'vault-picker',
      focusNewTabs: files.focusNewTabs !== false,
      updateLinks: files.updateLinks !== false,
      confirmBeforeDelete: files.confirmBeforeDelete !== false,
      deleteMode: files.deleteMode === 'permanent' ? 'permanent' : 'trash',
    },
    customFonts,
  };
}

// --- color helpers -------------------------------------------------------

export interface Hsv {
  h: number; // 0-360
  s: number; // 0-1
  v: number; // 0-1
}

export function hexToHsv(hex: string): Hsv {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num) || full.length !== 6) return hexToHsv(DEFAULT_ACCENT);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

export function hsvToHex(hsv: Hsv): string {
  const h = ((hsv.h % 360) + 360) % 360;
  const s = Math.min(1, Math.max(0, hsv.s));
  const v = Math.min(1, Math.max(0, hsv.v));
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let rgb: [number, number, number];
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const [r, g, b] = rgb;
  const to = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const { h, s, v } = hexToHsv(hex);
  const parsed = hsvToHex({ h, s, v });
  return [
    Number.parseInt(parsed.slice(1, 3), 16),
    Number.parseInt(parsed.slice(3, 5), 16),
    Number.parseInt(parsed.slice(5, 7), 16),
  ];
}

function shiftLightness(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex).map((n) => n / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;
  const saturation =
    delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1) || 1);
  let hue = 0;
  if (delta !== 0) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  if (hue < 0) hue += 360;
  const l = Math.min(0.92, Math.max(0.12, lightness + amount));
  const chroma = (1 - Math.abs(2 * l - 1)) * saturation;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - chroma / 2;
  let rgb: [number, number, number];
  if (hue < 60) rgb = [chroma, x, 0];
  else if (hue < 120) rgb = [x, chroma, 0];
  else if (hue < 180) rgb = [0, chroma, x];
  else if (hue < 240) rgb = [0, x, chroma];
  else if (hue < 300) rgb = [x, 0, chroma];
  else rgb = [chroma, 0, x];
  const [rr, gg, bb] = rgb;
  const to = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${to(rr)}${to(gg)}${to(bb)}`;
}

export interface AccentShades {
  accent: string;
  hover: string;
  active: string;
  soft: string;
  ring: string;
  selected: string;
}

/** Derive the token shades DESIGN.md expects from one picked accent color. */
export function deriveAccent(hex: string): AccentShades {
  const accent = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toLowerCase() : DEFAULT_ACCENT;
  const [r, g, b] = hexToRgb(accent);
  return {
    accent,
    hover: shiftLightness(accent, 0.07),
    active: shiftLightness(accent, -0.08),
    soft: `rgba(${r}, ${g}, ${b}, 0.14)`,
    ring: `rgba(${r}, ${g}, ${b}, 0.45)`,
    selected: `rgba(${r}, ${g}, ${b}, 0.12)`,
  };
}

export function fontStackFor(
  family: string,
  customFonts: CustomFont[],
): string {
  const preset = FONT_PRESETS.find((item) => item.family === family);
  if (preset) return preset.stack;
  if (customFonts.some((font) => font.family === family)) {
    return `"${family}", system-ui, sans-serif`;
  }
  // Unknown family (e.g. a removed custom font): fall back to the default.
  return FONT_PRESETS[0].stack;
}

export function customFontUrl(vault: string, file: string): string {
  return `/api/vaults/${encodeURIComponent(vault)}/settings/fonts/${encodeURIComponent(file)}`;
}

const CUSTOM_FONT_STYLE_ID = 'topaz-custom-fonts';

// CSS custom properties that carry appearance into tokens.css consumers.
export function applySettingsToDocument(settings: VaultSettings, vault: string | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const shades = deriveAccent(settings.appearance.accent);
  root.style.setProperty('--accent', shades.accent);
  root.style.setProperty('--accent-hover', shades.hover);
  root.style.setProperty('--accent-active', shades.active);
  root.style.setProperty('--accent-soft', shades.soft);
  root.style.setProperty('--accent-ring', shades.ring);
  root.style.setProperty('--bg-selected', shades.selected);
  root.style.setProperty(
    '--font-content',
    fontStackFor(settings.appearance.fontFamily, settings.customFonts),
  );
  root.style.setProperty('--font-size-content', `${settings.appearance.fontSize}px`);
  root.style.setProperty(
    '--content-max-width',
    settings.editor.readableLineLength ? '760px' : 'none',
  );

  document.getElementById(CUSTOM_FONT_STYLE_ID)?.remove();
  if (vault && settings.customFonts.length > 0) {
    const style = document.createElement('style');
    style.id = CUSTOM_FONT_STYLE_ID;
    style.textContent = settings.customFonts
      .map(
        (font) =>
          `@font-face { font-family: "${font.family.replace(/"/g, '')}"; src: url("${customFontUrl(vault, font.file)}") format("${font.file.toLowerCase().endsWith('.woff2') ? 'woff2' : font.file.toLowerCase().endsWith('.woff') ? 'woff' : font.file.toLowerCase().endsWith('.otf') ? 'opentype' : 'truetype'}"); font-weight: 400 700; font-style: normal; }`,
      )
      .join('\n');
    document.head.appendChild(style);
  }
}

// --- last-opened pointer (browser-local; points at the vault whose settings
// decide the root startup behaviour) --------------------------------------

export interface LastOpen {
  vault: string;
  path: string | null;
}

const LAST_OPEN_KEY = 'topaz-last-open';

export function getLastOpen(): LastOpen | null {
  try {
    const raw = localStorage.getItem(LAST_OPEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastOpen>;
    if (typeof parsed.vault !== 'string' || !parsed.vault) return null;
    return { vault: parsed.vault, path: typeof parsed.path === 'string' ? parsed.path : null };
  } catch {
    return null;
  }
}

export function setLastOpen(vault: string, path: string | null): void {
  try {
    localStorage.setItem(LAST_OPEN_KEY, JSON.stringify({ vault, path }));
  } catch {
    // storage unavailable (private mode): startup falls back to the picker
  }
}
