import { useId, type CSSProperties } from "react";

/**
 * The PR Partner mark: a geometric "P" — a stem plus a ring (a link).
 * It reads as "P" for Partner, and the ring is the connection between
 * two partners. White glyph on the Programming Hero gradient tile
 * (violet #9F39F5 → magenta #B92ECC → coral #E3228D → #E6316C).
 * Drawn chunky on purpose so it stays legible at 40px in the sidebar
 * and at 16px as a favicon. No animation.
 */
export function LogoMark({ size = 40 }: { size?: number }) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop stopColor="#9F39F5" />
          <stop offset="0.38" stopColor="#B92ECC" />
          <stop offset="0.7" stopColor="#E3228D" />
          <stop offset="1" stopColor="#E6316C" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="13" fill={`url(#${gid})`} />
      <rect x="15" y="12" width="6.5" height="24" rx="3.25" fill="#fff" />
      <circle cx="26" cy="19.5" r="8" fill="none" stroke="#fff" strokeWidth="6.5" />
    </svg>
  );
}

/**
 * Sidebar / auth brand lockup: logo tile + wordmark. One component so the
 * three places that show it (sidebar, login, setup) can never drift.
 */
export function BrandLockup({ style }: { style?: CSSProperties }) {
  return (
    <div className="brand" style={style}>
      <span className="brandmark">
        <LogoMark size={40} />
      </span>
      <div>
        <b>PR Partner</b>
        <span>Relation Management</span>
        <span className="brandph">Programming Hero</span>
      </div>
    </div>
  );
}
