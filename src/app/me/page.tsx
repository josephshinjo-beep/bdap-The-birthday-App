import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { MeView } from "./me-view";

export const metadata: Metadata = { title: "Your profile", alternates: { canonical: "/me" }, robots: { index: false, follow: false } };

export default function MePage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <MeView />
    </Suspense>
  );
}
