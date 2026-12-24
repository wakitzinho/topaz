interface GemMarkProps {
  size?: number;
  className?: string;
}

/** Topaz logo (trial asset: inspo/logo-maybe.png, copied to web/public/logo.png). Decorative; pair with a text label. */
export function GemMark({ size = 20, className }: GemMarkProps) {
  return (
    <img
      src="/logo.png"
      alt=""
      aria-hidden="true"
      draggable={false}
      width={size}
      height={size}
      className={className ? `block ${className}` : 'block'}
    />
  );
}
