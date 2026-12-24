import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GraphSettingsPanel } from './GraphSettingsPanel';
import { DEFAULT_GRAPH_SETTINGS } from '../lib/graph';
import type { GraphSettings } from '../lib/graph';

function renderPanel(settings: Partial<GraphSettings> = {}) {
  const onChange = vi.fn();
  const onClose = vi.fn();
  const onReset = vi.fn();
  const onAnimate = vi.fn();
  const result = render(
    <GraphSettingsPanel
      settings={{ ...DEFAULT_GRAPH_SETTINGS, ...settings }}
      onChange={onChange}
      onClose={onClose}
      onReset={onReset}
      onAnimate={onAnimate}
      saveError="could not save"
    />,
  );
  return { ...result, onChange, onClose, onReset, onAnimate };
}

describe('GraphSettingsPanel', () => {
  it('starts with all sections collapsed and toggles them', async () => {
    const user = userEvent.setup();
    const { onChange } = renderPanel();
    const searchWrap = screen
      .getByPlaceholderText('Search files...')
      .closest('.topaz-graph-section-body-wrap');
    expect(searchWrap).toHaveAttribute('data-open', 'false');
    expect(searchWrap).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('switch', { name: 'Tags' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    await user.click(screen.getByRole('button', { name: 'Filters' }));
    expect(onChange).toHaveBeenLastCalledWith({ 'collapse-filter': false });

    await user.click(screen.getByRole('button', { name: 'Groups' }));
    expect(onChange).toHaveBeenLastCalledWith({ 'collapse-color-groups': false });

    await user.click(screen.getByRole('button', { name: 'Display' }));
    expect(onChange).toHaveBeenLastCalledWith({ 'collapse-display': false });

    await user.click(screen.getByRole('button', { name: 'Forces' }));
    expect(onChange).toHaveBeenLastCalledWith({ 'collapse-forces': false });
  });

  it('renders controls and emits patches when expanded', async () => {
    const user = userEvent.setup();
    const { onChange, onClose, onReset, onAnimate } = renderPanel({
      'collapse-filter': false,
      'collapse-color-groups': false,
      'collapse-display': false,
      'collapse-forces': false,
    });

    expect(screen.getByPlaceholderText('Search files...')).toHaveValue('');
    await user.click(screen.getByRole('switch', { name: 'Tags' }));
    expect(onChange).toHaveBeenLastCalledWith({ showTags: true });

    await user.click(screen.getByRole('switch', { name: 'Attachments' }));
    expect(onChange).toHaveBeenLastCalledWith({ showAttachments: true });

    await user.click(screen.getByRole('switch', { name: 'Existing files only' }));
    expect(onChange).toHaveBeenLastCalledWith({ hideUnresolved: true });

    await user.click(screen.getByRole('switch', { name: 'Orphans' }));
    expect(onChange).toHaveBeenLastCalledWith({ showOrphans: false });

    expect(screen.getByText('0.52')).toBeInTheDocument();
    expect(screen.getByText('10.00')).toBeInTheDocument();
    expect(screen.getAllByText('1.00')).toHaveLength(3);
    expect(screen.getByText('250')).toBeInTheDocument();
    expect(screen.getByLabelText('Center force')).toHaveValue('0.518713248970312');
    expect(screen.getByLabelText('Link distance')).toHaveValue('250');

    await user.click(screen.getByRole('button', { name: /new group/i }));
    expect(onChange).toHaveBeenLastCalledWith({
      colorGroups: [{ query: '', color: '#e8a33d' }],
    });

    await user.click(screen.getByRole('button', { name: 'Animate' }));
    expect(onAnimate).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'reset graph settings' }));
    expect(onReset).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'collapse all graph settings' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('alert')).toHaveTextContent('could not save');
  });

  it('renders and edits existing color groups', async () => {
    const user = userEvent.setup();
    const { onChange } = renderPanel({
      'collapse-color-groups': false,
      colorGroups: [
        { query: 'tag:#work', color: '#e8a33d' },
        { query: 'path:drafts', color: '#57ab6d' },
      ],
    });

    const queryInputs = screen.getAllByPlaceholderText('tag:#tag or path:folder');
    expect(queryInputs).toHaveLength(2);
    expect(queryInputs[0]).toHaveValue('tag:#work');

    await user.click(screen.getByRole('button', { name: 'remove group 1' }));
    expect(onChange).toHaveBeenLastCalledWith({
      colorGroups: [{ query: 'path:drafts', color: '#57ab6d' }],
    });
  });
});
