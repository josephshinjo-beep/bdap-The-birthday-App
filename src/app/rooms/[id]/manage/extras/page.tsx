import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { ExtrasView } from "./extras-view";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]/manage/extras">): Promise<Metadata> {
  const { id } = await params;
  return { title: "Payments, code & plate", alternates: { canonical: `/rooms/${id}/manage/extras` } };
}

export default function ExtrasPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ExtrasView />
    </Suspense>
  );
}
