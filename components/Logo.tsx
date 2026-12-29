import { useId, type CSSProperties } from "react";

/**
 * The PR Partner mark: a geometric "P" — a stem plus a ring (a link).
 * It reads as "P" for Partner, and the ring is the connection between
 * two partners. Dark navy glyph on the bright lime tile
 * (lime #D8F651 → #C6F135 → #A8E10C), matching the screenshot's lime
 * buttons with dark text.
 * Drawn chunky on purpose so it stays legible at 40px in the sidebar
 * and at 16px as a favicon. No animation.
 */
export function LogoMark({ size = 40 }: { size?: number }) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop stopColor="#D8F651" />
          <stop offset="0.5" stopColor="#C6F135" />
          <stop offset="1" stopColor="#A8E10C" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="13" fill={`url(#${gid})`} />
      <rect x="15" y="12" width="6.5" height="24" rx="3.25" fill="#16213A" />
      <circle cx="26" cy="19.5" r="8" fill="none" stroke="#16213A" strokeWidth="6.5" />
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
