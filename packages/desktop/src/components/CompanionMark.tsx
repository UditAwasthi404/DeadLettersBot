/** In-app companion / brand marks for Kitty personalization. */

import ultronCat from "../assets/ultron/ultron-cat.jpg";
import type { CompanionMarkId } from "../design/personalization.ts";

export type CompanionMarkProps = {
  id?: CompanionMarkId;
  size?: number;
  className?: string;
};

function Face({
  ear,
  wink = false,
  blush = false,
  smile = "soft",
}: {
  ear: string;
  wink?: boolean;
  blush?: boolean;
  smile?: "soft" | "wide";
}) {
  return (
    <>
      <rect x="2" y="2" width="28" height="28" rx="13" className="kitty-mark-fur" fill="currentColor" />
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
        d={smile === "wide" ? "M15.2 18.6c.7.9 1.9.9 2.6 0" : "M15.4 18.8c.6.55 1.6.55 2.2 0"}
        className="kitty-mark-eye"
        strokeWidth="1.35"
        strokeLinecap="round"
        fill="none"
      />
    </>
  );
}

function MarkBody({ id }: { id: CompanionMarkId }) {
  switch (id) {
    case "kitty-classic":
      return <Face ear="M8 13 7 6l7 4 2-4 2 4 7-4-1 7" />;
    case "kitty-wink":
      return <Face ear="M8.5 13.5 8 6l6.5 4.5 2-3.8 2 3.8L25 6l-.5 7.5" wink />;
    case "kitty-blush":
      return <Face ear="M9 14 7.5 6.5l7 4.2 2.2-4.4 2.2 4.4 7-4.2L19.5 14" blush />;
    case "kitty-smile":
      return <Face ear="M8 14 6.8 7.2l7.4 3.6 2.3-4.6 2.3 4.6 7.4-3.6L25.2 14" blush smile="wide" />;
    case "fox":
      return (
        <>
          <rect x="2" y="2" width="28" height="28" rx="13" className="kitty-mark-fur" fill="currentColor" />
          <path d="M8 22 7 8l9 6 9-6-1 14c0 4-4 6-8 6s-8-2-8-6z" className="kitty-mark-face" />
          <circle cx="13" cy="16" r="1.4" className="kitty-mark-eye" />
          <circle cx="20" cy="16" r="1.4" className="kitty-mark-eye" />
          <path d="M16.5 18.2 14.8 20.4h3.4z" className="kitty-mark-eye" />
        </>
      );
    case "owl":
      return (
        <>
          <rect x="2" y="2" width="28" height="28" rx="13" className="kitty-mark-fur" fill="currentColor" />
          <ellipse cx="16" cy="17" rx="9" ry="8" className="kitty-mark-face" />
          <circle cx="12.2" cy="15.5" r="3.1" className="kitty-mark-blush" opacity="0.35" />
          <circle cx="19.8" cy="15.5" r="3.1" className="kitty-mark-blush" opacity="0.35" />
          <circle cx="12.2" cy="15.5" r="1.35" className="kitty-mark-eye" />
          <circle cx="19.8" cy="15.5" r="1.35" className="kitty-mark-eye" />
          <path d="M15.2 19.2h1.6l-.8 1.5z" className="kitty-mark-eye" />
        </>
      );
    case "bunny":
      return (
        <>
          <rect x="2" y="2" width="28" height="28" rx="13" className="kitty-mark-fur" fill="currentColor" />
          <path d="M11 14c-1-5 .2-8 2.2-8 1.2 0 2 2.2 2.2 5.2.2-3 1-5.2 2.2-5.2 2 0 3.2 3 2.2 8" className="kitty-mark-face" />
          <ellipse cx="16" cy="19" rx="7.5" ry="6.5" className="kitty-mark-face" />
          <circle cx="13.2" cy="18.2" r="1.3" className="kitty-mark-eye" />
          <circle cx="18.8" cy="18.2" r="1.3" className="kitty-mark-eye" />
          <ellipse cx="16" cy="20.6" rx="1.1" ry="0.7" className="kitty-mark-blush" />
        </>
      );
    case "bear":
      return (
        <>
          <rect x="2" y="2" width="28" height="28" rx="13" className="kitty-mark-fur" fill="currentColor" />
          <circle cx="9.5" cy="11" r="3.2" className="kitty-mark-face" />
          <circle cx="22.5" cy="11" r="3.2" className="kitty-mark-face" />
          <ellipse cx="16" cy="18" rx="8.5" ry="7.5" className="kitty-mark-face" />
          <circle cx="13" cy="17" r="1.35" className="kitty-mark-eye" />
          <circle cx="19" cy="17" r="1.35" className="kitty-mark-eye" />
          <ellipse cx="16" cy="20.2" rx="2" ry="1.4" className="kitty-mark-eye" />
        </>
      );
    case "panda":
      return (
        <>
          <rect x="2" y="2" width="28" height="28" rx="13" className="kitty-mark-fur" fill="currentColor" />
          <circle cx="9.2" cy="11.2" r="2.8" className="kitty-mark-eye" opacity="0.55" />
          <circle cx="22.8" cy="11.2" r="2.8" className="kitty-mark-eye" opacity="0.55" />
          <ellipse cx="16" cy="18" rx="8.2" ry="7.2" className="kitty-mark-face" />
          <ellipse cx="12.5" cy="17.2" rx="2.6" ry="2.2" className="kitty-mark-eye" opacity="0.5" />
          <ellipse cx="19.5" cy="17.2" rx="2.6" ry="2.2" className="kitty-mark-eye" opacity="0.5" />
          <circle cx="12.5" cy="17.2" r="1.1" className="kitty-mark-eye" />
          <circle cx="19.5" cy="17.2" r="1.1" className="kitty-mark-eye" />
          <ellipse cx="16" cy="20.4" rx="1.4" ry="1" className="kitty-mark-blush" />
        </>
      );
    case "bird":
      return (
        <>
          <rect x="2" y="2" width="28" height="28" rx="13" className="kitty-mark-fur" fill="currentColor" />
          <ellipse cx="15" cy="17" rx="8" ry="7" className="kitty-mark-face" />
          <path d="M21 16c3 .4 5.2 2 5.8 3.6-2.2.2-4.4-.4-5.8-1.6z" className="kitty-mark-eye" />
          <circle cx="13.5" cy="15.5" r="1.5" className="kitty-mark-eye" />
          <circle cx="13.9" cy="15.1" r="0.45" className="kitty-mark-face" />
        </>
      );
    case "cloud":
      return (
        <>
          <rect x="2" y="2" width="28" height="28" rx="13" className="kitty-mark-fur" fill="currentColor" />
          <path
            d="M10 20c-2.4 0-4-1.6-4-3.6S8.2 13 10.2 13c.4-2.2 2.4-3.8 4.8-3.8 2.6 0 4.7 1.8 5 4.2 2 0 3.6 1.5 3.6 3.4S22 20 20 20H10z"
            className="kitty-mark-face"
          />
          <circle cx="13" cy="16.5" r="1.1" className="kitty-mark-eye" />
          <circle cx="18" cy="16.5" r="1.1" className="kitty-mark-eye" />
          <path d="M14.8 18.4c.5.4 1.4.4 1.9 0" className="kitty-mark-eye" strokeWidth="1.2" strokeLinecap="round" fill="none" />
        </>
      );
    case "spark-seal":
      return (
        <>
          <rect x="2" y="2" width="28" height="28" rx="13" className="kitty-mark-fur" fill="currentColor" />
          <path
            d="M16 6.5l1.6 4.8H23l-4 3.1 1.5 4.9L16 16.8l-4.5 2.5 1.5-4.9-4-3.1h5.4z"
            className="kitty-mark-face"
          />
          <circle cx="13.5" cy="14.8" r="1.05" className="kitty-mark-eye" />
          <circle cx="18.5" cy="14.8" r="1.05" className="kitty-mark-eye" />
        </>
      );
    case "ultron-cat":
      return (
        <>
          <defs>
            <clipPath id="ultron-cat-clip">
              <circle cx="16" cy="16" r="14" />
            </clipPath>
          </defs>
          <circle cx="16" cy="16" r="14" fill="#0a0a0c" />
          <image
            href={ultronCat}
            x="2"
            y="2"
            width="28"
            height="28"
            preserveAspectRatio="xMidYMid slice"
            clipPath="url(#ultron-cat-clip)"
          />
        </>
      );
    default:
      if (id.startsWith("letter-")) {
        return (
          <>
            <rect x="4" y="8" width="24" height="16" rx="2" className="kitty-mark-fur" fill="#eef1f8" />
            <path d="M4 8 16 16 28 8" className="kitty-mark-face" fill="none" stroke="#7c9cff" />
            <circle cx="16" cy="16" r="2" className="kitty-mark-blush" fill="#ff6b6b" />
          </>
        );
      }
      if (id.startsWith("sentinel-")) {
        return (
          <>
            <path d="M16 4 28 10v12L16 28 4 22V10z" className="kitty-mark-fur" fill="#2a2d33" />
            <path d="M10 14h12" className="kitty-mark-eye" stroke="#ff1f3d" strokeWidth="2" />
            <circle cx="16" cy="10" r="1.5" className="kitty-mark-blush" fill="#ff1f3d" />
          </>
        );
      }
      return <Face ear="M8 13 7 6l7 4 2-4 2 4 7-4-1 7" />;
  }
}

export function CompanionMark({ id = "kitty-classic", size = 20, className }: CompanionMarkProps) {
  if (id === "ultron-cat") {
    return (
      <img
        src={ultronCat}
        alt=""
        width={size}
        height={size}
        className={`${className ?? ""} companion-mark-ultron`.trim()}
        aria-hidden="true"
      />
    );
  }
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
      <MarkBody id={id} />
    </svg>
  );
}
