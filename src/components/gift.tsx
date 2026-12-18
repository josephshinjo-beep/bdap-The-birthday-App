"use client";
import { useId } from "react";

/**
 * The bdap gift box: gradient pink box, glossy sun ribbon and bow, sparkles.
 * `stage` drives the unwrap: 0 idle, 1 first tap (lid rattles), 2 second tap
 * (lid lifts, glow peeks out), 3 open (lid flies off, rays + sparkle burst).
 * `open` is the old boolean shorthand for stage 3. Small sizes (login) get a
 * calmer version: gentle bob, no sparkle show.
 */
export function GiftArt({ size = 170, open = false, stage }: { size?: number; open?: boolean; stage?: number }) {
  const s = Math.max(0, Math.min(3, stage ?? (open ? 3 : 0)));
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const box = `gift-box-${uid}`;
  const lid = `gift-lid-${uid}`;
  const ribbon = `gift-ribbon-${uid}`;
  const glow = `gift-glow-${uid}`;
  const clip = `gift-clip-${uid}`;

  return (
    <span
      aria-hidden="true"
      data-stage={s}
      className={`gift relative block ${size < 100 ? "gift--small" : ""}`}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 200 200" width={size} height={size} className="block overflow-visible">
        <defs>
          <linearGradient id={box} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--accent-soft)" />
            <stop offset="55%" stopColor="var(--accent)" />
            <stop offset="100%" stopColor="var(--pill-pink-ink)" />
          </linearGradient>
          <linearGradient id={lid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--pill-pink-bg)" />
            <stop offset="35%" stopColor="var(--accent-soft)" />
            <stop offset="100%" stopColor="var(--accent)" />
          </linearGradient>
          <linearGradient id={ribbon} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--sun-deep)" />
            <stop offset="45%" stopColor="var(--sun)" />
            <stop offset="70%" stopColor="var(--pill-sun-bg)" />
            <stop offset="100%" stopColor="var(--sun-deep)" />
          </linearGradient>
          <radialGradient id={glow} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--pill-sun-bg)" stopOpacity="0.95" />
            <stop offset="55%" stopColor="var(--sun)" stopOpacity="0.45" />
            <stop offset="100%" stopColor="var(--sun)" stopOpacity="0" />
          </radialGradient>
          <clipPath id={clip}>
            <rect x="35" y="84" width="130" height="92" rx="10" />
          </clipPath>
        </defs>

        {/* light rays behind everything, burst out on open */}
        <g className="gift-rays" fill="var(--sun)">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
            <path key={deg} d="M100 84 L94 22 L106 22 Z" opacity="0.55" transform={`rotate(${deg} 100 84)`} />
          ))}
        </g>

        <ellipse className="gift-shadow" cx="100" cy="184" rx="62" ry="9" fill="var(--shade-soft)" />

        <g className="gift-bob">
          {/* glow from inside the box */}
          <ellipse className="gift-glow" cx="100" cy="82" rx="66" ry="30" fill={`url(#${glow})`} />

          <g className="gift-box">
            {/* inside of the box, revealed as the lid lifts */}
            <rect x="42" y="76" width="116" height="16" rx="8" fill="var(--plum)" />
            <ellipse className="gift-glow" cx="100" cy="83" rx="48" ry="9" fill={`url(#${glow})`} />
            {/* body */}
            <rect x="35" y="84" width="130" height="92" rx="10" fill={`url(#${box})`} />
            <g clipPath={`url(#${clip})`}>
              {/* side shading for depth */}
              <path d="M138 84 L165 84 L165 176 L128 176 Z" fill="var(--plum)" opacity="0.16" />
              <rect x="35" y="84" width="14" height="92" fill="#fff" opacity="0.14" />
              {/* confetti-dot + star pattern */}
              <g fill="#fff" opacity="0.35">
                <circle cx="56" cy="108" r="3.5" />
                <circle cx="72" cy="140" r="2.6" />
                <circle cx="54" cy="160" r="2.2" />
                <circle cx="128" cy="112" r="3" />
                <circle cx="146" cy="146" r="2.4" />
                <circle cx="120" cy="162" r="2" />
              </g>
              <g fill="var(--pill-sun-bg)" opacity="0.8">
                <path d="M64 122 l2.2 4.8 4.8 2.2 -4.8 2.2 -2.2 4.8 -2.2 -4.8 -4.8 -2.2 4.8 -2.2 Z" />
                <path d="M140 128 l1.8 4 4 1.8 -4 1.8 -1.8 4 -1.8 -4 -4 -1.8 4 -1.8 Z" />
              </g>
              {/* vertical ribbon + gloss */}
              <rect x="88" y="84" width="24" height="92" fill={`url(#${ribbon})`} />
              <rect x="93" y="84" width="5" height="92" fill="#fff" opacity="0.45" />
              {/* bottom shade */}
              <rect x="35" y="162" width="130" height="14" fill="var(--plum)" opacity="0.14" />
            </g>
            <rect x="35" y="84" width="130" height="92" rx="10" fill="none" stroke="var(--pill-pink-ink)" strokeOpacity="0.35" strokeWidth="2" />
          </g>

          {/* seam glow peeking out at stage 2 */}
          <rect className="gift-seam" x="40" y="80" width="120" height="7" rx="3.5" fill="var(--sun)" />

          {/* lid + bow fly off together */}
          <g className="gift-lid">
            <g className="gift-lid-rattle">
              {/* bow tails */}
              <g className="gift-bow">
                <path d="M94 52 C78 58 70 70 72 82 L84 76 L90 84 C92 72 94 62 94 52 Z" fill="var(--sun-deep)" />
                <path d="M106 52 C122 58 130 70 128 82 L116 76 L110 84 C108 72 106 62 106 52 Z" fill="var(--sun-deep)" />
                {/* bow loops */}
                <path d="M100 48 C78 26 52 24 46 40 C41 54 62 66 100 54 Z" fill={`url(#${ribbon})`} stroke="var(--sun-deep)" strokeWidth="2" />
                <path d="M100 48 C122 26 148 24 154 40 C159 54 138 66 100 54 Z" fill={`url(#${ribbon})`} stroke="var(--sun-deep)" strokeWidth="2" />
                <path d="M96 50 C82 38 64 36 58 43 C64 52 82 55 96 53 Z" fill="var(--sun-deep)" opacity="0.45" />
                <path d="M104 50 C118 38 136 36 142 43 C136 52 118 55 104 53 Z" fill="var(--sun-deep)" opacity="0.45" />
                {/* knot */}
                <rect x="89" y="42" width="22" height="18" rx="7" fill={`url(#${ribbon})`} stroke="var(--sun-deep)" strokeWidth="2" />
                <rect x="94" y="45" width="5" height="12" rx="2.5" fill="#fff" opacity="0.55" />
              </g>
              {/* lid */}
              <rect x="27" y="60" width="146" height="32" rx="10" fill={`url(#${lid})`} />
              <rect x="27" y="84" width="146" height="8" rx="4" fill="var(--pill-pink-ink)" opacity="0.35" />
              <rect x="35" y="64" width="60" height="7" rx="3.5" fill="#fff" opacity="0.4" />
              <rect x="88" y="60" width="24" height="32" fill={`url(#${ribbon})`} />
              <rect x="93" y="60" width="5" height="32" fill="#fff" opacity="0.45" />
              <rect x="27" y="60" width="146" height="32" rx="10" fill="none" stroke="var(--pill-pink-ink)" strokeOpacity="0.35" strokeWidth="2" />
            </g>
          </g>

          {/* sparkles */}
          <g className="gift-sparkles" fill="var(--sun)">
            <path className="gift-sparkle" d="M34 52 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 Z" />
            <path className="gift-sparkle" d="M166 44 l2.6 6 6 2.6 -6 2.6 -2.6 6 -2.6 -6 -6 -2.6 6 -2.6 Z" />
            <path className="gift-sparkle" d="M154 104 l2.2 5 5 2.2 -5 2.2 -2.2 5 -2.2 -5 -5 -2.2 5 -2.2 Z" fill="var(--accent-soft)" />
            <path className="gift-sparkle" d="M42 118 l2 4.6 4.6 2 -4.6 2 -2 4.6 -2 -4.6 -4.6 -2 4.6 -2 Z" fill="var(--sky)" />
            <circle className="gift-sparkle" cx="100" cy="18" r="3.4" fill="var(--mint)" />
          </g>
        </g>
      </svg>
    </span>
  );
}
