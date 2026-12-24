import { noteTitleFromPath } from './routes';

export interface ParsedNoteContent {
  title: string;
  body: string;
}

function parseHeadingLine(line: string): string | null {
  const match = /^ {0,3}#{1,6}(?:[ \t]+(.*))?$/.exec(line.replace(/\r$/, ''));
  if (!match) return null;
  return (match[1] ?? '').replace(/[ \t]+#+[ \t]*$/, '').trim();
}

/** Split optional Obsidian YAML frontmatter from the note body. */
function splitFrontmatter(content: string): { frontmatter: string; rest: string } {
  if (!content.startsWith('---\n')) {
    return { frontmatter: '', rest: content };
  }
  let offset = 4;
  while (offset <= content.length) {
    const newline = content.indexOf('\n', offset);
    const line = content.slice(offset, newline === -1 ? content.length : newline);
    if (line === '---' || line === '...') {
      const end = newline === -1 ? content.length : newline + 1;
      return { frontmatter: content.slice(0, end), rest: content.slice(end) };
    }
    if (newline === -1) break;
    offset = newline + 1;
  }
  return { frontmatter: '', rest: content };
}

/**
 * Split a markdown file into its title (first-line heading) and body.
 * Optional YAML frontmatter stays intact at the top of the body. Files without
 * a heading fall back to the filename stem and keep all text as the body so
 * nothing is lost.
 */
export function parseNoteContent(content: string, path: string): ParsedNoteContent {
  const fallbackTitle = noteTitleFromPath(path);
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const { frontmatter, rest: contentAfterFrontmatter } = splitFrontmatter(normalized);
  const newline = contentAfterFrontmatter.indexOf('\n');
  const firstLine =
    newline === -1 ? contentAfterFrontmatter : contentAfterFrontmatter.slice(0, newline);
  const rest = newline === -1 ? '' : contentAfterFrontmatter.slice(newline + 1);
  const heading = parseHeadingLine(firstLine);
  if (heading !== null) {
    const body = rest.startsWith('\n') ? rest.slice(1) : rest;
    return { title: heading || fallbackTitle, body: `${frontmatter}${body}` };
  }
  if (contentAfterFrontmatter.trim() === '') {
    return { title: fallbackTitle, body: frontmatter };
  }
  const body = `${frontmatter}${contentAfterFrontmatter.replace(/^\n+/, '')}`;
  return { title: fallbackTitle, body };
}

/** Compose canonical content, keeping frontmatter first and then `# title`. */
export function composeNoteContent(title: string, body: string): string {
  const cleanTitle = title.replace(/\r?\n/g, ' ').trim() || 'untitled';
  const { frontmatter, rest } = splitFrontmatter(body);
  if (frontmatter) {
    return rest.length > 0
      ? `${frontmatter}# ${cleanTitle}\n\n${rest}`
      : `${frontmatter}# ${cleanTitle}\n`;
  }
  return body.length > 0 ? `# ${cleanTitle}\n\n${body}` : `# ${cleanTitle}\n`;
}

function stripControlCharacters(value: string): string {
  let result = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    result += code < 32 || code === 127 ? ' ' : char;
  }
  return result;
}

/** Turn free-form title text into a safe filename stem. */
export function sanitizeNoteTitle(raw: string): string {
  let value = stripControlCharacters(raw)
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  value = value.replace(/^\.+/, '').replace(/\.+$/g, '').trim();
  value = value.replace(/\.md$/i, '').replace(/[. ]+$/g, '').trim();
  if (!value) return 'untitled';
  return value.slice(0, 100).trim() || 'untitled';
}

/** Rewrite (or insert) the first-line H1 with a new title while keeping the body. */
export function withNoteTitle(content: string, title: string, path: string): string {
  const parsed = parseNoteContent(content, path);
  return composeNoteContent(title, parsed.body);
}
