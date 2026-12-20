import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLoading } from "@/components/ui";
import { WallView } from "./wall-view";
import { NonMemberRoom } from "@/components/non-member-room";
import { NothingHere } from "@/components/nothing-here";
import { getServerSupabase } from "@/lib/supabase/server";
import { serverDataMode } from "@/lib/supabase/env";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]/wall/[celebrationId]">): Promise<Metadata> {
  const { id, celebrationId } = await params;
  return { title: "Birthday wall", robots: { index: false, follow: false }, alternates: { canonical: `/rooms/${id}/wall/${celebrationId}` } };
}

/** Resolves auth + room access server-side before rendering anything user-specific. */
async function WallAccessResolver({ params }: { params: Promise<{ id: string; celebrationId: string }> }) {
  const { id, celebrationId } = await params;
  const originalPath = `/rooms/${id}/wall/${celebrationId}`;
  if (serverDataMode === "supabase") {
    const sb = await getServerSupabase();
    const { data: { user } } = await sb.auth.getUser();
    // During static generation there are no cookies yet; the boundary suspends
    // and this runs on request with the real session. The proxy + AuthGate
    // redirect signed-out visitors at request time.
    if (!user) return null;

    const { data: access } = await sb.rpc("room_access_state", { p_room: id });
    const rows = access as Array<{ state: string }> | null;
    const state = rows?.[0]?.state;
    if (state === "not_found") return <NothingHere />;
    if (state === "not_member") return <NonMemberRoom roomId={id} originalPath={originalPath} />;
  }
  return <WallView />;
}

export default function WallPage({ params }: PageProps<"/rooms/[id]/wall/[celebrationId]">) {
  return (
    <Suspense fallback={<PageLoading />}>
      <WallAccessResolver params={params} />
    </Suspense>
  );
}
