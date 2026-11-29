import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { EditView } from "./edit-view";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]/manage/edit">): Promise<Metadata> {
  const { id } = await params;
  return { title: "Edit room", alternates: { canonical: `/rooms/${id}/manage/edit` } };
}

export default function EditPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <EditView />
    </Suspense>
  );
}
