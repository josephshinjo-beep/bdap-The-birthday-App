"use client";
import { useState } from "react";
import { data } from "@/lib/data";
import { useSyncScope } from "@/lib/offline-outbox";
import { useAsync } from "@/lib/use-async";
import { formatRupees } from "@/lib/upi";
import type { Poll, PollOptionInput } from "@/lib/types";
import { ErrorNote, Loading, OfflineDetails, SyncBadge } from "./ui";
import { TrophyIcon } from "@/components/icons";

/**
 * Votes for a celebration (e.g. cake flavour), disabled unless enabled.
 * Admins can enable voting, add more questions, close each (the winner's price
 * becomes the total) or delete it. Voters tap "Vote" before choosing an option.
 */
export function PollCard({ celebrationId, canManage, onChanged }: { celebrationId: string; canManage: boolean; onChanged?: () => void }) {
  const polls = useAsync(() => data.listPolls(celebrationId), [celebrationId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const pollsSyncing = useSyncScope(`polls:${celebrationId}`);

  async function run(fn: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await fn();
      polls.reload();
      onChanged?.();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (polls.loading) return <Loading label="Loading the vote" />;
  if (polls.error && !polls.data) {
    return <OfflineDetails onRetry={polls.reload} />;
  }
  const list = polls.data ?? [];

  const builder = adding ? (
    <PollBuilder
      isFirst={list.length === 0}
      onCreate={async (q, opts) => {
        if (await run(() => data.createPoll(celebrationId, q, opts))) {
          setAdding(false);
        }
      }}
      onCancel={() => {
        setError(null);
        setAdding(false);
      }}
      busy={busy}
      error={error}
    />
  ) : null;

  // Disabled by default: only show an enable button for admins when no vote exists.
  if (list.length === 0) {
    if (!canManage) return null;
    return (
      builder ?? (
        <section className="card flex items-center justify-between gap-3">
          <div>
            <h2 className="label">Vote (optional)</h2>
            <p className="hint mt-1">Ask the room to pick a cake or gift. Disabled unless you enable it.</p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm shrink-0"
            onClick={() => {
              setError(null);
              setAdding(true);
            }}
          >
            Enable voting
          </button>
        </section>
      )
    );
  }

  return (
    <div className={`flex flex-col gap-3 ${pollsSyncing ? "sync-pending" : ""}`}>
      {pollsSyncing && <SyncBadge active label="Sending question when online" />}
      {list.map((poll, i) => (
        <PollView key={poll.id} poll={poll} index={i} total={list.length} canManage={canManage} busy={busy} run={run} />
      ))}
      {canManage &&
        (builder ?? (
          <button
            type="button"
            className="btn-secondary btn-sm self-start"
            disabled={busy}
            onClick={() => {
              setError(null);
              setAdding(true);
            }}
          >
            + Add another question
          </button>
        ))}
      {!adding && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

function PollView({
  poll,
  index,
  total,
  canManage,
  busy,
  run,
}: {
  poll: Poll;
  index: number;
  total: number;
  canManage: boolean;
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<boolean>;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Options stay disabled by default; users tap Vote (or Change vote) to enable them.
  const [armed, setArmed] = useState(false);
  const open = poll.status === "open";
  const isOfflineTemp = poll.id.startsWith("offline-");
  const syncing = useSyncScope(`poll:${poll.id}`) || isOfflineTemp;
  const canTap = open && armed && !isOfflineTemp;
  const max = Math.max(1, ...poll.options.map((o) => o.votes));
  const winnerOption = poll.options.find((o) => o.id === poll.winnerOptionId);

  return (
    <section aria-labelledby={`poll-${poll.id}`} className={`card flex flex-col gap-2.5 ${syncing ? "sync-pending" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={`poll-${poll.id}`} className="label">
          {total > 1 ? `Vote · Question ${index + 1}` : "Vote"}
        </h2>
        <div className="flex items-center gap-1.5">
          <SyncBadge active={syncing} label="Syncing" />
          <span className={`pill ${open ? "pill-mint" : ""}`}>{open ? `Open · ${poll.totalVotes} votes` : `Closed · ${poll.totalVotes} votes`}</span>
        </div>
      </div>
      <p className="font-display text-lg font-bold text-plum">{poll.question}</p>
      <ul className="flex flex-col gap-2" role={open ? "radiogroup" : undefined} aria-label={poll.question}>
        {poll.options.map((o) => {
          const mine = poll.myVote === o.id;
          const winner = poll.winnerOptionId === o.id;
          return (
            <li key={o.id}>
              <button
                type="button"
                role={open ? "radio" : undefined}
                aria-checked={open ? mine : undefined}
                disabled={!canTap || busy}
                onClick={async () => {
                  if (await run(() => data.votePoll(poll.id, o.id))) {
                    setArmed(false);
                  }
                }}
                className={`relative w-full overflow-hidden rounded-md border-2 px-3 py-2.5 text-left transition-colors ${
                  mine || winner ? "border-plum" : "border-line"
                } ${canTap ? "hover:border-plum" : "cursor-default opacity-80"}`}
              >
                <span aria-hidden="true" className={`absolute inset-y-0 left-0 ${winner ? "bg-[var(--pill-sun-bg)]" : "bg-[var(--pill-mint-bg)]"}`} style={{ width: `${(o.votes / max) * 100}%` }} />
                <span className="relative flex items-center justify-between gap-2">
                  <span className="font-bold text-plum">
                    {winner && <TrophyIcon className="mr-1 text-sun-deep" />}
                    {o.label}
                    {mine && <span className="ml-1.5 text-xs font-bold text-ok">✓ your vote</span>}
                  </span>
                  <span className="shrink-0 text-sm text-muted">
                    {o.price != null && <b className="mr-2 text-plum">{formatRupees(o.price)}</b>}
                    {o.votes}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {open && !canTap && !isOfflineTemp && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-sm" onClick={() => setArmed(true)}>
            {poll.myVote ? "Change vote" : "Vote"}
          </button>
          {poll.myVote && <span className="hint">Vote recorded. Tap Change vote to switch.</span>}
        </div>
      )}
      {open && canTap && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="hint">Tap an option to vote.</p>
          <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => setArmed(false)}>
            Cancel
          </button>
        </div>
      )}
      {!open && (
        <p className="hint">
          {winnerOption?.price != null ? "The winner's price became the total expense, split equally." : "Voting is closed."}
        </p>
      )}
      {canManage && (
        <div className="flex flex-wrap gap-2">
          {open && !isOfflineTemp && (
            <button type="button" className="btn btn-sm" disabled={busy || poll.totalVotes === 0} onClick={() => void run(() => data.closePoll(poll.id))}>
              Close vote and use the winner
            </button>
          )}
          {confirmDelete ? (
            <>
              <button type="button" className="btn-secondary btn-sm !border-danger !text-danger" disabled={busy} onClick={() => void run(() => data.deletePoll(poll.id))}>
                Delete vote
              </button>
              <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmDelete(false)}>
                Keep
              </button>
            </>
          ) : (
            <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function PollBuilder({
  isFirst,
  onCreate,
  onCancel,
  busy,
  error,
}: {
  isFirst: boolean;
  onCreate: (question: string, options: PollOptionInput[]) => void;
  onCancel: () => void;
  busy: boolean;
  error: string | null;
}) {
  const [question, setQuestion] = useState(isFirst ? "Which cake should we get?" : "");
  const [options, setOptions] = useState<{ label: string; price: string }[]>(
    isFirst
      ? [
          { label: "Chocolate truffle", price: "" },
          { label: "Red velvet", price: "" },
        ]
      : [
          { label: "", price: "" },
          { label: "", price: "" },
        ],
  );

  const filledOptions = options.filter((o) => o.label.trim());
  const pricesOk = filledOptions.every((o) => {
    if (!o.price.trim()) return true;
    const n = Math.round(Number(o.price));
    return Number.isFinite(n) && n >= 1 && n <= 1_000_000;
  });
  const valid = Boolean(question.trim()) && filledOptions.length >= 2 && pricesOk;

  return (
    <section aria-labelledby="poll-new" className="card flex flex-col gap-2.5">
      <h2 id="poll-new" className="label">
        {isFirst ? "Start a vote (e.g. cake flavour)" : "Add another question"}
      </h2>
      <div>
        <label htmlFor="poll-q" className="label">
          Question
        </label>
        <input
          id="poll-q"
          className="field"
          maxLength={120}
          placeholder={isFirst ? "Which cake should we get?" : "e.g. Gift idea or timing"}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="label mb-1">Options and optional prices</legend>
        {options.map((o, i) => (
          <div key={i} className="flex gap-2">
            <label className="sr-only" htmlFor={`opt-${i}`}>
              Option {i + 1}
            </label>
            <input
              id={`opt-${i}`}
              className="field flex-1"
              placeholder={`Option ${i + 1}`}
              maxLength={60}
              value={o.label}
              onChange={(e) => setOptions((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
            />
            <label className="sr-only" htmlFor={`price-${i}`}>
              Price for option {i + 1}
            </label>
            <input
              id={`price-${i}`}
              className="field w-28"
              type="number"
              inputMode="numeric"
              placeholder="₹ price"
              min={1}
              max={1000000}
              value={o.price}
              onChange={(e) => setOptions((l) => l.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))}
            />
            {options.length > 2 && (
              <button type="button" className="btn-secondary btn-sm" aria-label={`Remove option ${i + 1}`} onClick={() => setOptions((l) => l.filter((_, j) => j !== i))}>
                ✕
              </button>
            )}
          </div>
        ))}
        {options.length < 8 && (
          <button type="button" className="btn-secondary btn-sm self-start" onClick={() => setOptions((l) => [...l, { label: "", price: "" }])}>
            + Add option
          </button>
        )}
      </fieldset>
      <p className="hint">When you close a vote, a winning option with a price becomes the total expense and updates the split.</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn"
          disabled={!valid || busy}
          onClick={() =>
            onCreate(
              question.trim(),
              filledOptions.map((o) => ({ label: o.label.trim(), price: o.price.trim() ? Math.round(Number(o.price)) : null })),
            )
          }
        >
          {isFirst ? "Start the vote" : "Add question"}
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}
