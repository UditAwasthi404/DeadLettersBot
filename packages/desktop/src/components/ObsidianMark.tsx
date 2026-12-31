/** Compact DeadLettersBot mark for the Obsidian look. */
export function ObsidianMark({ size = 22 }: { size?: number }) {
  return (
    <svg
      className="obsidian-mark"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.2 7.2 12 13.1 19.8 7.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="17.4" cy="8.2" r="1.15" fill="var(--obs-cyan, currentColor)" />
    </svg>
  );
}
