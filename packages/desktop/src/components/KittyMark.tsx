/** Nimbus-style kitty face marks for bot avatars. */

export type KittyMarkVariant = 0 | 1 | 2 | 3;

/** Soft cloud-kitten faces; variant shifts ear tilt / blush / whisker mood. */
export function KittyMark({
  variant = 0,
  size = 20,
  className,
}: {
  variant?: KittyMarkVariant;
  size?: number;
  className?: string;
}) {
  const ear =
    variant === 1
      ? "M9 14 7.5 6.5l7 4.2 2.2-4.4 2.2 4.4 7-4.2L19.5 14"
      : variant === 2
        ? "M8.5 13.5 8 6l6.5 4.5 2-3.8 2 3.8L25 6l-.5 7.5"
        : variant === 3
          ? "M8 14 6.8 7.2l7.4 3.6 2.3-4.6 2.3 4.6 7.4-3.6L25.2 14"
          : "M8 13 7 6l7 4 2-4 2 4 7-4-1 7";

  const blush = variant === 1 || variant === 3;
  const wink = variant === 2;

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="13"
        className="kitty-mark-fur"
        fill="currentColor"
      />
      <path d={`${ear}c0 6-3 10-8 10s-8-4-8-11z`} className="kitty-mark-face" />
      {wink ? (
        <>
          <path
            d="M11.2 15.2c1.1-.2 2 .4 2.4 1.1"
            className="kitty-mark-eye"
            strokeWidth="1.6"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="20" cy="15.2" r="1.45" className="kitty-mark-eye" />
        </>
      ) : (
        <>
          <circle cx="13" cy="15.2" r="1.45" className="kitty-mark-eye" />
          <circle cx="20" cy="15.2" r="1.45" className="kitty-mark-eye" />
        </>
      )}
      {blush && (
        <>
          <ellipse cx="10.2" cy="18.2" rx="1.6" ry="1" className="kitty-mark-blush" />
          <ellipse cx="22.8" cy="18.2" rx="1.6" ry="1" className="kitty-mark-blush" />
        </>
      )}
      <path
        d={
          variant === 3
            ? "M15.2 18.6c.7.9 1.9.9 2.6 0"
            : "M15.4 18.8c.6.55 1.6.55 2.2 0"
        }
        className="kitty-mark-eye"
        strokeWidth="1.35"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}
