interface GemMarkProps {
  size?: number;
  className?: string;
}

/** Topaz's own faceted gem mark. Decorative; pair with a text label. */
export function GemMark({ size = 20, className }: GemMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M6.75 4.25h10.5L21 9.5 12 20.5 3 9.5l3.75-5.25Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M3 9.5h18M8.1 4.25 6.75 9.5 12 20.5l5.25-11-1.35-5.25M6.75 9.5l5.25-5.25 5.25 5.25"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}
