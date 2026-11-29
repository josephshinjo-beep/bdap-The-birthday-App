import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { ManageView } from "./manage-view";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]/manage">): Promise<Metadata> {
  const { id } = await params;
  return { title: "Moderator dashboard", alternates: { canonical: `/rooms/${id}/manage` } };
}

export default function ManagePage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ManageView />
    </Suspense>
  );
}
