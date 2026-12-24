import { formatWords, saveStatusLabel } from '../lib/format';
import type { SaveStatus, TextStats } from '../lib/format';

interface StatusBarProps {
  hasNote: boolean;
  status: SaveStatus;
  stats: TextStats;
}

export function StatusBar({ hasNote, status, stats }: StatusBarProps) {
  const charLabel = stats.chars === 1 ? '1 char' : `${stats.chars} chars`;
  const statusClass =
    status === 'conflict' || status === 'error'
      ? 'text-danger'
      : status === 'saving' || status === 'dirty'
        ? 'text-secondary'
        : 'text-muted';

  return (
    <footer
      aria-label="status bar"
      className="flex h-[26px] flex-none items-center justify-between gap-3 border-t border-hairline bg-surface px-3 text-[11px] leading-none text-muted"
    >
      <span className="truncate">
        {hasNote ? `${formatWords(stats.words)} · ${charLabel}` : 'no note open'}
      </span>
      {hasNote ? (
        <span role="status" aria-live="polite" className={`truncate ${statusClass}`}>
          {saveStatusLabel(status)}
        </span>
      ) : null}
    </footer>
  );
}
