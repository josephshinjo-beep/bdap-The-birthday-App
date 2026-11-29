import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { WallView } from "./wall-view";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]/wall/[celebrationId]">): Promise<Metadata> {
  const { id, celebrationId } = await params;
  return { title: "Birthday wall", robots: { index: false, follow: false }, alternates: { canonical: `/rooms/${id}/wall/${celebrationId}` } };
}

export default function WallPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <WallView />
    </Suspense>
  );
}
