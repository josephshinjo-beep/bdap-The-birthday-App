"use client";
import Link from "next/link";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { EmptyState, Page, Loading } from "@/components/ui";
import { data } from "@/lib/data";
import type { JoinRequestStatus } from "@/lib/types";
import { LockIcon } from "@/components/icons";

/**
 * The single non-member state for shared links (/rooms/[id] and
 * /rooms/[id]/wall/[celebrationId]). Never reveals the room name or any
 * room details. Offers "Ask moderator to join to view the wish", "Join with a code",
 * and "Go to my rooms". No "back to the room" button is shown to non-members.
 */
export function NonMemberRoom({ roomId, originalPath }: { roomId: string; originalPath: string }) {
  const router = useRouter();
  const state = useAsyncJoinRequestState(roomId);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const canRequest = state.data === "none";

  useEffect(() => {
    // Already a member (defensive; server should have routed us to the room).
    if (state.data === "member") router.replace(`/rooms/${roomId}`);
  }, [state.data, roomId, router]);

  async function sendRequest() {
    if (sending || !canRequest) return;
    setSending(true);
    setError(null);
    try {
      const r = await data.requestJoinFromLink(roomId, message.trim() || null, originalPath);
      if (r.status === "member") {
        router.replace(`/rooms/${roomId}`);
        return;
      }
      if (r.status === "pending") {
        setSent(true);
        return;
      }
      if (r.status === "cooldown") {
        setError("Please wait before asking to join this room again.");
      } else if (r.status === "rate_limited") {
        setError("Too many join attempts today. Wait a while before trying again.");
      } else {
        setError("Joining this room isn't available right now. Try entering a code instead.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send your request. Try again.");
    } finally {
      setSending(false);
    }
  }

  function joinWithCode() {
    router.push("/join");
  }

  if (state.loading) return <Page><Loading /></Page>;
  if (state.error && state.data === undefined) {
    return (
      <Page>
        <EmptyState title="You're not in this room">
          Couldn&apos;t check your access to this room. Try again.
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:justify-center w-full">
            <button type="button" className="btn w-full sm:w-auto" onClick={joinWithCode}>
              Join with a code
            </button>
            <Link href="/rooms" className="btn-secondary w-full sm:w-auto">
              Go to my rooms
            </Link>
          </div>
        </EmptyState>
      </Page>
    );
  }

  return (
    <Page>
      <EmptyState
        title="You're not in this room"
        action={
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:justify-center w-full">
            {sent || state.data === "pending" ? (
              <button type="button" className="btn w-full sm:w-auto" disabled>
                <LockIcon className="mr-2" /> Asking the moderator to let you view the wish
              </button>
            ) : (
              <button type="button" className="btn-secondary w-full sm:w-auto" onClick={joinWithCode}>
                Join with a code
              </button>
            )}
            <Link href="/rooms" className="btn-secondary w-full sm:w-auto">
              Go to my rooms
            </Link>
          </div>
        }
      >
        {canRequest && !sent && (
          <form onSubmit={(e) => { e.preventDefault(); void sendRequest(); }} className="mt-3 flex flex-col gap-2 text-left w-full">
            <label className="label block">Your message (optional)</label>
            <textarea
              className="field min-h-16 [overflow-wrap:anywhere]"
              maxLength={120}
              placeholder="I&apos;m from Cs 2"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={sending || sent}
            />
            <p className="hint text-[12px]">{message.length}/120</p>
            {error && (
              <p role="alert" className="flex items-start gap-1.5 text-sm font-bold text-danger">
                <span aria-hidden="true">!</span>{error}
              </p>
            )}
            {!error && (
              <button type="submit" className="btn w-full" disabled={sending || sent}>
                {sending ? "Sending…" : "Request to join"}
              </button>
            )}
          </form>
        )}
        {!canRequest && !sent && state.data !== "pending" && (
          <p className="a-sub mt-2">
            {error ? error : "Ask a class moderator for the room code, or try again later."}
          </p>
        )}
      </EmptyState>
    </Page>
  );
}

function useAsyncJoinRequestState(roomId: string) {
  const [dataState, setDataState] = useState<{ data: JoinRequestStatus | undefined; error: Error | null; loading: boolean }>({ data: undefined, error: null, loading: true });
  useEffect(() => {
    let live = true;
    data.joinRequestState(roomId).then(
      (s) => live && setDataState({ data: s, error: null, loading: false }),
      (e) => live && setDataState({ data: undefined, error: e, loading: false }),
    );
    return () => { live = false; };
  }, [roomId]);
  return dataState;
}
