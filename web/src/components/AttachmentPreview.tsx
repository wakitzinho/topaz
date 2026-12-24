import { useState } from 'react';
import { attachmentUrl } from '../lib/attachments';
import { fileName } from '../lib/routes';
import { EmptyState } from './EmptyState';

interface AttachmentPreviewProps {
  vault: string;
  path: string;
}

export function AttachmentPreview({ vault, path }: AttachmentPreviewProps) {
  const [failed, setFailed] = useState(false);
  const src = attachmentUrl(vault, path);
  const name = fileName(path);

  if (failed) {
    return (
      <div className="flex h-full items-center justify-center px-6">
        <EmptyState
          title="couldn't load image"
          description={name}
          action={
            <a
              href={src}
              target="_blank"
              rel="noreferrer"
              className="topaz-btn topaz-btn-ghost"
            >
              open image
            </a>
          }
        />
      </div>
    );
  }

  return (
    <div className="topaz-scroll h-full overflow-auto bg-editor p-6">
      <figure className="flex min-h-full flex-col items-center justify-center gap-3">
        <img
          src={src}
          alt={name}
          className="h-auto max-w-full rounded-[8px] border border-hairline bg-app object-contain"
          onError={() => setFailed(true)}
        />
        <figcaption className="text-[11px] text-muted">{path}</figcaption>
      </figure>
    </div>
  );
}
