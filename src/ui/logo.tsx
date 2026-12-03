/** Two warp threads crossed by one weft: the mark drawn as a single weave repeat. */
export function Logo({ size = 34, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className={className} aria-hidden>
      <rect width="40" height="40" rx="12" fill="rgb(255 255 255 / 0.24)" stroke="rgb(255 255 255 / 0.5)" />
      <g stroke="#fff" strokeWidth="3.4" strokeLinecap="round" fill="none">
        <path d="M14 9v9M14 24v7" />
        <path d="M26 9v7M26 22v9" opacity="0.75" />
        <path d="M8 21h15M29 19h3" />
      </g>
    </svg>
  );
}
