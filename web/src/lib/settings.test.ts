import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCENT,
  DEFAULT_FONT_SIZE,
  deriveAccent,
  fontStackFor,
  hexToHsv,
  hsvToHex,
  normalizeSettings,
} from './settings';

describe('normalizeSettings', () => {
  it('defaults to gold accent, 16px font and vault-picker startup', () => {
    const settings = normalizeSettings(null);
    expect(settings.appearance.accent).toBe(DEFAULT_ACCENT);
    expect(settings.appearance.fontSize).toBe(DEFAULT_FONT_SIZE);
    expect(settings.appearance.fontFamily).toBe('Inter');
    expect(settings.files.startup).toBe('vault-picker');
    expect(settings.files.deleteMode).toBe('trash');
    expect(settings.editor.inlineTitle).toBe(true);
    expect(settings.appearance.showMiniSidebar).toBe(true);
  });

  it('honours the mini sidebar appearance toggle', () => {
    expect(normalizeSettings({ appearance: { showMiniSidebar: false } }).appearance.showMiniSidebar).toBe(
      false,
    );
  });

  it('clamps font size and rejects bad enum values', () => {
    const settings = normalizeSettings({
      appearance: { accent: 'purple', fontSize: 99 },
      files: { startup: 'explode', deleteMode: 'shred' },
    });
    expect(settings.appearance.accent).toBe(DEFAULT_ACCENT);
    expect(settings.appearance.fontSize).toBe(24);
    expect(settings.files.startup).toBe('vault-picker');
    expect(settings.files.deleteMode).toBe('trash');
  });

  it('parses explicit booleans', () => {
    const settings = normalizeSettings({
      editor: { inlineTitle: false, spellcheck: false },
      files: { updateLinks: false, confirmBeforeDelete: false, deleteMode: 'permanent' },
    });
    expect(settings.editor.inlineTitle).toBe(false);
    expect(settings.editor.spellcheck).toBe(false);
    expect(settings.files.updateLinks).toBe(false);
    expect(settings.files.confirmBeforeDelete).toBe(false);
    expect(settings.files.deleteMode).toBe('permanent');
  });
});

describe('hsv conversion', () => {
  it('round-trips the imperial gold', () => {
    const hsv = hexToHsv('#e8a33d');
    expect(hsv.h).toBeGreaterThan(30);
    expect(hsv.h).toBeLessThan(45);
    expect(hsvToHex(hsv)).toBe('#e8a33d');
  });

  it('round-trips pure colors', () => {
    for (const hex of ['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#000000']) {
      expect(hsvToHex(hexToHsv(hex))).toBe(hex);
    }
  });
});

describe('deriveAccent', () => {
  it('derives distinct hover/active shades and rgba soft/ring from gold', () => {
    const shades = deriveAccent('#e8a33d');
    expect(shades.accent).toBe('#e8a33d');
    expect(shades.hover).not.toBe(shades.accent);
    expect(shades.active).not.toBe(shades.accent);
    expect(shades.soft).toBe('rgba(232, 163, 61, 0.14)');
    expect(shades.ring).toBe('rgba(232, 163, 61, 0.45)');
    expect(shades.selected).toBe('rgba(232, 163, 61, 0.12)');
  });

  it('honours a picked color', () => {
    const shades = deriveAccent('#57ab6d');
    expect(shades.accent).toBe('#57ab6d');
    expect(shades.soft).toBe('rgba(87, 171, 109, 0.14)');
  });
});

describe('fontStackFor', () => {
  it('returns preset stacks and custom families', () => {
    expect(fontStackFor('Source Serif 4', [])).toContain('Source Serif 4');
    expect(fontStackFor('JetBrains Mono', [])).toContain('JetBrains Mono');
    expect(fontStackFor('fancy', [{ family: 'fancy', file: 'fancy.woff2' }])).toContain(
      '"fancy"',
    );
    expect(fontStackFor('removed-font', [])).toContain('Inter');
  });
});
