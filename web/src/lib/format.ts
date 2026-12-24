export interface TextStats {
  words: number;
  chars: number;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
}

export function textStats(content: string): TextStats {
  const trimmed = content.trim();
  return {
    words: trimmed.length === 0 ? 0 : trimmed.split(/\s+/u).length,
    chars: content.length,
  };
}

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'conflict' | 'error';

export function saveStatusLabel(status: SaveStatus): string {
  switch (status) {
    case 'saved':
      return 'saved';
    case 'dirty':
      return 'unsaved';
    case 'saving':
      return 'saving…';
    case 'conflict':
      return 'conflict';
    case 'error':
      return "couldn't save";
  }
}

export function formatWords(words: number): string {
  return words === 1 ? '1 word' : `${words} words`;
}

export interface HeadingItem {
  level: number;
  text: string;
  line: number;
}

export function extractOutline(content: string): HeadingItem[] {
  const headings: HeadingItem[] = [];
  let inFence = false;
  const lines = content.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) {
      headings.push({
        level: match[1].length,
        text: match[2].trim(),
        line: index + 1,
      });
    }
  }
  return headings;
}
