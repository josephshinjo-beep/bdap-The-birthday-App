import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { RoomView } from "./room-view";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]">): Promise<Metadata> {
  const { id } = await params;
  return { title: "Room", alternates: { canonical: `/rooms/${id}` } };
}

export default function RoomPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <RoomView />
    </Suspense>
  );
}
