/**
 * TypeWit mark: a typewriter's fan of typebars striking one point, under a typed line
 * and its cursor. One colour (currentColor). Same drawing as public/brand/mark-white.svg
 * (see scripts/brand.py).
 */
export function Logo({ className = "logo" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M38.49 28.40L58.95 29.65A27 27 0 0 1 57.00 38.21L38.02 30.46A6.5 6.5 0 0 0 38.49 28.40ZM37.67 31.17L55.57 41.18A27 27 0 0 1 50.09 48.04L36.36 32.83A6.5 6.5 0 0 0 37.67 31.17ZM35.73 33.32L47.51 50.10A27 27 0 0 1 39.60 53.91L33.83 34.24A6.5 6.5 0 0 0 35.73 33.32ZM33.06 34.41L36.39 54.64A27 27 0 0 1 27.61 54.64L30.94 34.41A6.5 6.5 0 0 0 33.06 34.41ZM30.17 34.24L24.40 53.91A27 27 0 0 1 16.49 50.10L28.27 33.32A6.5 6.5 0 0 0 30.17 34.24ZM27.64 32.83L13.91 48.04A27 27 0 0 1 8.43 41.18L26.33 31.17A6.5 6.5 0 0 0 27.64 32.83ZM25.98 30.46L7.00 38.21A27 27 0 0 1 5.05 29.65L25.51 28.40A6.5 6.5 0 0 0 25.98 30.46Z" />
      <circle cx="32" cy="28" r="3" />
      <rect x="9" y="15" width="17" height="4" rx="2" />
      <rect x="30" y="9" width="4" height="13" rx="2" />
    </svg>
  );
}

/** The name as set in the logo, in one colour. */
export function Wordmark() {
  return <span className="wordmark">TypeWit</span>;
}
