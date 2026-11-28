// The way into someone's birthday wall: a small piece of the wall itself (its paper,
// cork frame and three notes), so it reads as "the wall" without a sentence about it.
import Link from "next/link";

export function WallTile({ href, firstName }: { href: string; firstName: string }) {
  return (
    <Link href={href} className="wall-tile" aria-label={`${firstName}'s birthday wall: stick a note`}>
      <span className="min-w-0">
        <b className="wall-tile__title">{firstName}&apos;s wall</b>
        <span className="wall-tile__sub">Stick a note</span>
      </span>
      <span className="wall-tile__notes" aria-hidden="true">
        <i className="wall-tile__note wall-tile__note--sun" />
        <i className="wall-tile__note wall-tile__note--mint" />
        <i className="wall-tile__note wall-tile__note--pink" />
      </span>
    </Link>
  );
}
