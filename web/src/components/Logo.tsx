export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <defs>
        <linearGradient id="nx-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--accent)" />
          <stop offset="1" stopColor="var(--cyan)" />
        </linearGradient>
      </defs>
      <path d="M16 2 28 9v14l-12 7L4 23V9z" fill="none" stroke="url(#nx-g)" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="16" cy="16" r="4" fill="url(#nx-g)" />
      <path d="M16 12V6M19.5 18l5 3M12.5 18l-5 3" stroke="url(#nx-g)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
