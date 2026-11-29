import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { JoinView } from "./join-view";

export const metadata: Metadata = { title: "Join your class room", alternates: { canonical: "/join" }, robots: { index: false, follow: true } };

export default function JoinPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <JoinView />
    </Suspense>
  );
}
