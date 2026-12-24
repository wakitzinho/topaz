import type { ReactNode } from 'react';
import { GemMark } from './GemMark';

interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({ title, description, action, compact = false }: EmptyStateProps) {
  return (
    <div
      className={
        compact
          ? 'flex flex-col items-center px-4 py-8 text-center'
          : 'flex h-full flex-col items-center justify-center px-6 py-12 text-center'
      }
    >
      <span className="text-muted">
        <GemMark size={compact ? 24 : 32} />
      </span>
      <h2
        className={
          compact
            ? 'mt-3 text-[13px] font-medium text-primary'
            : 'mt-4 text-[15px] font-medium text-primary'
        }
      >
        {title}
      </h2>
      {description ? (
        <p className="mt-1.5 max-w-[340px] text-[12px] leading-relaxed text-secondary">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
