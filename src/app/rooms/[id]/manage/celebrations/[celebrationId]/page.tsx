import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { PlanView } from "./plan-view";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]/manage/celebrations/[celebrationId]">): Promise<Metadata> {
  const { id, celebrationId } = await params;
  return { title: "Plan a celebration", robots: { index: false, follow: false }, alternates: { canonical: `/rooms/${id}/manage/celebrations/${celebrationId}` } };
}

export default function PlanPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <PlanView />
    </Suspense>
  );
}
