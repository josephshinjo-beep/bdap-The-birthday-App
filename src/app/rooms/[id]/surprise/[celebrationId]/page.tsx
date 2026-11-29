import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { SurpriseView } from "./surprise-view";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]/surprise/[celebrationId]">): Promise<Metadata> {
  const { id, celebrationId } = await params;
  return { title: "A secret surprise", robots: { index: false, follow: false }, alternates: { canonical: `/rooms/${id}/surprise/${celebrationId}` } };
}

export default function SurprisePage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SurpriseView />
    </Suspense>
  );
}
