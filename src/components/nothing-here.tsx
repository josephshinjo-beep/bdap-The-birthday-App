import Link from "next/link";
import { EmptyState, Page } from "@/components/ui";

/** Single not-found state for room/wall links: no room info, no "back to the room". */
export function NothingHere() {
  return (
    <Page>
      <EmptyState title="Nothing here" action={<Link href="/rooms" className="btn w-full">Go to my rooms</Link>}>
        This link doesn&apos;t exist or has moved.
      </EmptyState>
    </Page>
  );
}
