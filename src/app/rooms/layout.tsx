import type { Metadata } from "next";

// Every room screen is private: never indexed, links not followed.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function RoomsLayout({ children }: LayoutProps<"/rooms">) {
  return children;
}
