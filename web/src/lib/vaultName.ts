const FORBIDDEN = new Set(['\\', '/', ':', '*', '?', '"', '<', '>', '|']);

function isForbidden(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code < 0x20 || code === 0x7f || FORBIDDEN.has(char);
}

export function sanitizeVaultName(raw: string): string {
  const cleaned = [...raw.trim()]
    .map((char) => (isForbidden(char) ? '-' : char))
    .join('')
    .replace(/^\.+/, '')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
    .replace(/\.+$/, '')
    .trim();
  return cleaned || 'vault';
}

export function validateVaultName(raw: string): string | null {
  if (raw.trim().length === 0) return 'enter a vault name';
  if (raw.trim() !== raw) return 'name cannot start or end with spaces';
  if ([...raw].length > 80) return 'name must be 80 characters or fewer';
  if (raw.startsWith('.')) return 'name cannot start with a dot';
  if (raw.endsWith('.')) return 'name cannot end with a dot';
  if ([...raw].some(isForbidden)) return 'name contains characters that are not allowed';
  return null;
}
