const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|avif)$/i;

/** Whether a vault path points at an image attachment Topaz can serve. */
export function isImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.test(path.split(/[?#]/)[0]);
}

/** Build the authenticated API URL that serves an image inside a vault. */
export function attachmentUrl(vault: string, path: string): string {
  const encodedPath = path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `/api/vaults/${encodeURIComponent(vault)}/attachments/${encodedPath}`;
}
