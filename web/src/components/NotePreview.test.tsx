import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NotePreview } from './NotePreview';

describe('NotePreview', () => {
  it('renders headings, emphasis, inline code, tags and lists', () => {
    const { container } = render(
      <NotePreview
        source={
          '---\ntitle: hidden\n---\n# Title\n\nSome **bold**, *italic*, ~~gone~~, ==mark==, `code` and #tag.\n\n- one\n- [x] done\n- [ ] todo\n\n1. first\n2. second\n'
        }
      />,
    );
    expect(container.querySelector('h1')?.textContent).toBe('Title');
    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(container.querySelector('em')?.textContent).toBe('italic');
    expect(container.querySelector('s')?.textContent).toBe('gone');
    expect(container.querySelector('mark')?.textContent).toBe('mark');
    expect(container.querySelector('code')?.textContent).toBe('code');
    expect(container.querySelector('.topaz-md-tag')?.textContent).toBe('#tag');
    expect(container.textContent).not.toContain('title: hidden');
    const lists = container.querySelectorAll('ul, ol');
    expect(lists).toHaveLength(2);
    const checks = container.querySelectorAll('.topaz-md-check');
    expect(checks).toHaveLength(2);
    expect(checks[0]).toHaveAttribute('data-checked', 'true');
    expect(checks[1]).toHaveAttribute('data-checked', 'false');
  });

  it('renders callouts, quotes, code blocks, rules and tables', () => {
    const { container } = render(
      <NotePreview
        source={[
          '> [!warning] Careful',
          '> watch out',
          '',
          '> plain quote',
          '',
          '```ts',
          'const a = 1;',
          '```',
          '',
          '---',
          '',
          '| Name | Count |',
          '| :--- | ---: |',
          '| apples | 3 |',
        ].join('\n')}
      />,
    );
    const callout = container.querySelector('.topaz-md-callout');
    expect(callout).toHaveClass('topaz-md-callout-warning');
    expect(callout?.textContent).toContain('Careful');
    expect(callout?.textContent).toContain('watch out');
    expect(container.querySelector('.topaz-md-quote')?.textContent).toContain('plain quote');
    expect(container.querySelector('.topaz-md-code')?.textContent).toContain('const a = 1;');
    expect(container.querySelector('hr')).not.toBeNull();
    const table = container.querySelector('table');
    expect(table?.querySelectorAll('th')).toHaveLength(2);
    expect(table?.querySelector('td')?.textContent).toBe('apples');
  });

  it('copies code blocks and uses hollow markers for nested bullets', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const original = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    try {
      const { container } = render(
        <NotePreview source={'```ts\nconst a = 1;\n```\n\n- top\n  - nested\n'} />,
      );
      expect(container.querySelector('.topaz-md-code-header')).toBeNull();
      const button = screen.getByRole('button', { name: 'copy code' });
      expect(button.querySelector('svg')).toBeTruthy();
      fireEvent.click(button);
      await waitFor(() => expect(writeText).toHaveBeenCalledWith('const a = 1;'));
      expect(button).toHaveAttribute('aria-label', 'code copied');

      const items = container.querySelectorAll('li');
      expect(items[0]).not.toHaveAttribute('style', expect.stringContaining('circle'));
      expect(items[1].getAttribute('style')).toContain('circle');
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        value: original,
        configurable: true,
      });
    }
  });

  it('makes wikilinks and vault links clickable', () => {
    const onOpenNote = vi.fn();
    const resolveLink = (target: string) =>
      target === 'Beta' ? 'notes/Beta.md' : target === 'Alpha' ? 'Alpha.md' : null;
    render(
      <NotePreview
        source={'See [[Beta|the beta note]] and [[Missing]] and [alpha](Alpha).'}
        resolveLink={resolveLink}
        onOpenNote={onOpenNote}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'the beta note' }));
    expect(onOpenNote).toHaveBeenCalledWith('notes/Beta.md');
    fireEvent.click(screen.getByRole('button', { name: 'alpha' }));
    expect(onOpenNote).toHaveBeenCalledWith('Alpha.md');
    expect(screen.getByText('Missing')).toHaveClass('topaz-md-wikilink-unresolved');
  });

  it('renders external links safely and resolves image embeds', () => {
    const { container } = render(
      <NotePreview
        vault="main"
        notePath="notes/Plan.md"
        source={'[site](https://example.com)\n\n![[pictures/chart.png]]\n\n![alt](pic.png)'}
      />,
    );
    const link = screen.getByRole('link', { name: 'site' });
    expect(link).toHaveAttribute('href', 'https://example.com');
    expect(link).toHaveAttribute('target', '_blank');
    const images = container.querySelectorAll('img');
    expect(images).toHaveLength(2);
    expect(images[0].getAttribute('src')).toBe(
      '/api/vaults/main/attachments/pictures/chart.png',
    );
    expect(images[1].getAttribute('src')).toBe(
      '/api/vaults/main/attachments/notes/pic.png',
    );
  });
});
