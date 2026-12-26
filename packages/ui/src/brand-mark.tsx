// SPDX-License-Identifier: AGPL-3.0-only
// The product's mark (docs/graphic-profile.md): an L whose foot is the bar of
// an A. Decoration beside the product's name, so it has no text of its own.

export function BrandMark({ className = "size-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={`shrink-0 ${className}`}>
      <rect width="64" height="64" rx="14" fill="#7f5bb5" />
      <g transform="translate(32 32) scale(1.15) translate(-33.5 -32)">
        <path
          d="M27.79 13.7A1.2 1.2 0 0 1 28.88 12L34.45 12A3 3 0 0 1 37.18 13.74L54.08 50.3A1.2 1.2 0 0 1 52.99 52L47.42 52A3 3 0 0 1 44.69 50.26z"
          fill="#dcc6f5"
        />
        <path
          d="M12 15A3 3 0 0 1 15 12L17.5 12A3 3 0 0 1 20.5 15L20.5 33A1 1 0 0 0 21.5 34L30.78 34A3 3 0 0 1 33.5 35.74L35.84 40.8A1.2 1.2 0 0 1 34.75 42.5L20 42.5A8 8 0 0 1 12 34.5z"
          fill="#fff"
        />
      </g>
    </svg>
  );
}
