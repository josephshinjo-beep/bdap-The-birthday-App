import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { WaitingView } from "./waiting-view";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]/waiting">): Promise<Metadata> {
  const { id } = await params;
  return { title: "Waiting for the moderator", alternates: { canonical: `/rooms/${id}/waiting` } };
}

export default function WaitingPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <WaitingView />
    </Suspense>
  );
}
