/** Kovrelon mark (0.9): a monogram "K" on a violet rounded square, as in the approved concepts. */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <defs>
        <linearGradient id="nx-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a78bfa" />
          <stop offset="1" stopColor="#6d28d9" />
        </linearGradient>
        <linearGradient id="nx-hi" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".28" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="url(#nx-bg)" />
      <rect x="1" y="1" width="30" height="15" rx="8" fill="url(#nx-hi)" />
      <path d="M9.5 9h3.2v5.7L18.1 9h3.9l-6.2 6.5L22.5 23h-4l-4.7-5.5-1.1 1.2V23H9.5z" fill="#fff" />
      <circle cx="24.6" cy="21.6" r="1.5" fill="#22d3ee" />
    </svg>
  );
}
