/** Soft envelope mascot used by the frosted look. Decorative; the parent names it. */
export function ThorMark({ size = 40 }: { size?: number }) {
  const height = Math.round(size * 0.87);
  return (
    <svg
      className="thor-mark"
      width={size}
      height={height}
      viewBox="0 0 120 104"
      aria-hidden="true"
      focusable="false"
    >
      <ellipse cx="60" cy="98" rx="34" ry="4.5" fill="var(--frost-ink)" opacity="0.12" />
      <rect
        x="18"
        y="83"
        width="16"
        height="12"
        rx="6"
        fill="var(--frost-foot)"
        stroke="var(--frost-foot-edge)"
      />
      <rect
        x="86"
        y="83"
        width="16"
        height="12"
        rx="6"
        fill="var(--frost-foot)"
        stroke="var(--frost-foot-edge)"
      />
      <rect
        x="8"
        y="16"
        width="104"
        height="72"
        rx="17"
        fill="var(--frost-white)"
        stroke="var(--frost-envelope-edge)"
        strokeWidth="1.2"
      />
      <path
        d="M14 76 L44 56 M106 76 L76 56"
        stroke="var(--frost-fold)"
        strokeWidth="1.6"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M13 24 Q14 20 19 21 L58 44 Q60 45.2 62 44 L101 21 Q106 20 107 24 Q107 27 104 29 L63 53 Q60 55 57 53 L16 29 Q13 27 13 24 Z"
        fill="var(--frost-flap)"
        stroke="var(--frost-flap-edge)"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <ellipse cx="45" cy="64" rx="4.6" ry="5.8" fill="var(--frost-ink)" />
      <ellipse cx="75" cy="64" rx="4.6" ry="5.8" fill="var(--frost-ink)" />
      <circle cx="46.6" cy="61.6" r="1.7" fill="var(--frost-white)" />
      <circle cx="76.6" cy="61.6" r="1.7" fill="var(--frost-white)" />
      <ellipse cx="35" cy="72" rx="5.5" ry="3" fill="var(--frost-blush)" opacity="0.35" />
      <ellipse cx="85" cy="72" rx="5.5" ry="3" fill="var(--frost-blush)" opacity="0.35" />
      <path
        d="M55 72 Q60 76.5 65 72"
        stroke="var(--frost-ink)"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}
