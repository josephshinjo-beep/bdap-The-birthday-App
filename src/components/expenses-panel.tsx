"use client";
import { useCallback, useState } from "react";
import { data } from "@/lib/data";
import { celebrate } from "@/lib/confetti";
import { formatISODayMonth, todayIST } from "@/lib/dates";
import { useSyncScope } from "@/lib/offline-outbox";
import { splitAmount } from "@/lib/split";
import { useAsync } from "@/lib/use-async";
import { formatRupees } from "@/lib/upi";
import { isAdminRole, type Expense, type Room } from "@/lib/types";
import { PaidClaim } from "./paid-claim";
import { PaymentSheet } from "./payment-sheet";
import { PayStatus } from "./pay-status";
import { PayersList } from "./payers-list";
import { UpiFields, ownerOptions, upiDraftValid, type UpiDraft } from "./room-settings";
import { EmptyState, ErrorNote, Loading, OfflineDetails, SyncBadge } from "./ui";

const STATUS: Record<Expense["status"], { label: string; cls: string }> = {
  requested: { label: "Waiting for approval", cls: "pill-pink" },
  approved: { label: "Collecting", cls: "pill-mint" },
  declined: { label: "Declined", cls: "" },
  closed: { label: "Closed", cls: "pill-sun" },
};

/**
 * Class expenses (not just birthdays): a moderator or co-moderator starts a split,
 * then everyone pays their equal share. Admins record who paid.
 */
export function ExpensesPanel({ room, memberCount, meId }: { room: Room; memberCount: number; meId: string }) {
  const expenses = useAsync(() => data.listExpenses(room.id), [room.id]);
  const isRep = isAdminRole(room.myRole);
  const isAdmin = isAdminRole(room.myRole);
  const [showForm, setShowForm] = useState(false);
  const [tab, setTab] = useState<"active" | "history">("active");
  const all = expenses.data ?? [];
  const history = all.filter((e) => isDone(e, isAdmin));
  const shown = tab === "history" ? history : all.filter((e) => !isDone(e, isAdmin));
  const listSyncing = useSyncScope(`expenses:${room.id}`);

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {tab === "history" ? (
          <h3 className="label">Payment history</h3>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="hint max-w-md">{isRep ? "Your splits go out to the class straight away." : ""}</p>
            <SyncBadge active={listSyncing} label="Sending split when online" />
          </div>
        )}
        <div className="ml-auto flex items-center gap-3">
          {(history.length > 0 || tab === "history") && (
            <button
              type="button"
              className="text-[13px] font-bold text-plum underline underline-offset-2"
              aria-pressed={tab === "history"}
              onClick={() => setTab(tab === "history" ? "active" : "history")}
            >
              {tab === "history" ? "Back to splits" : `Payment history (${history.length})`}
            </button>
          )}
          {isRep && tab === "active" && !showForm && (
            <button type="button" className="btn btn-sm" onClick={() => setShowForm(true)}>
              + New split
            </button>
          )}
        </div>
      </div>
      {showForm && tab === "active" && (
        <ExpenseForm
          room={room}
          memberCount={memberCount}
          meId={meId}
          onDone={() => {
            setShowForm(false);
            expenses.reload();
          }}
          onCancel={() => setShowForm(false)}
        />
      )}
      {expenses.loading ? (
        <Loading />
      ) : expenses.error && !expenses.data ? (
        <OfflineDetails onRetry={expenses.reload} />
      ) : tab === "history" && !shown.length ? (
        <EmptyState title="No payment history yet">Paid and closed splits show up here.</EmptyState>
      ) : !shown.length ? (
        <EmptyState title={history.length ? "All paid up" : "No class expenses yet"}>
          {history.length
            ? "Nothing to pay right now."
            : isRep
              ? "Start a split for a trip, printouts, a gift, anything the class shares."
              : "When a moderator starts a split (a trip, printouts…), it shows up here."}
        </EmptyState>
      ) : (
        <ul className="grid gap-3.5 lg:grid-cols-2">
          {shown.map((e) => (
            <li key={e.id}>
              <ExpenseCard expense={e} room={room} isRep={isRep} isAdmin={isAdmin} reload={expenses.reload} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Done for you: closed or declined, or (members) your payment is confirmed. Admins keep
 *  collecting splits in view so they can record who paid. */
function isDone(e: Expense, isAdmin: boolean) {
  return e.status === "closed" || e.status === "declined" || (!isAdmin && e.status === "approved" && e.myPaidAt != null);
}

function ExpenseCard({ expense: e, room, isRep, isAdmin, reload }: { expense: Expense; room: Room; isRep: boolean; isAdmin: boolean; reload: () => void }) {
  const [open, setOpen] = useState<"record" | null>(null);
  const [sheet, setSheet] = useState(false);
  const [amount, setAmount] = useState<number | null>(e.myAmount ?? e.splitAmount);
  const closeSheet = useCallback(() => setSheet(false), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const status = STATUS[e.status];
  const pct = e.eligibleCount ? Math.round((e.paidCount / e.eligibleCount) * 100) : 0;
  // The database counts the people a reminder actually reaches (never the caller).
  const unpaidOthers = e.unpaidCount;
  const overdue = e.status === "approved" && e.dueDate && e.dueDate < todayIST() && !e.myPaidAt;
  const isOfflineTemp = e.id.startsWith("offline-");
  const syncing = useSyncScope([`expense:${e.id}`, `expensePayers:${e.id}`]) || isOfflineTemp;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  }

  async function remindUnpaid() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const told = await data.remindExpenseUnpaid(e.id);
      setNotice(
        told === 0
          ? "Everyone else has paid, so no reminder was sent."
          : `Reminder pushed to ${told} ${told === 1 ? "person" : "people"} who haven't paid yet.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the reminder.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={`card flex h-full flex-col gap-2.5 ${e.status === "requested" ? "border-accent" : ""} ${syncing ? "sync-pending" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-display text-lg font-bold text-plum">{e.title}</h3>
          {e.purpose && <p className="text-[13px] text-muted">{e.purpose}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <SyncBadge active={syncing} label={isOfflineTemp ? "Sending split…" : "Syncing"} />
          <span className={`pill ${status.cls}`}>{status.label}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span>
          Total <b className="text-plum">{formatRupees(e.totalAmount)}</b>
        </span>
        {e.splitAmount != null && (
          <span>
            Each <b className="text-plum">{formatRupees(e.splitAmount)}</b>
          </span>
        )}
        {e.dueDate && (
          <span className={overdue ? "font-bold text-danger" : ""}>
            Due {formatISODayMonth(e.dueDate)}
            {overdue && " · overdue"}
          </span>
        )}
      </div>
      {isAdmin && e.createdByName && <p className="hint">Requested by {e.createdByName}</p>}

      {(e.status === "approved" || e.status === "closed") && (
        <>
          <div className="flex justify-between text-[13px]">
            <span>
              {e.paidCount} of {e.eligibleCount} paid
            </span>
            <span>{formatRupees(e.collected)} collected</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={e.paidCount} aria-valuemin={0} aria-valuemax={e.eligibleCount} aria-label={`${e.title}: people who paid`}>
            <i className="block h-full rounded-full bg-mint" style={{ width: `${pct}%` }} />
          </div>
        </>
      )}

      {e.status === "approved" && e.eligibleCount <= 1 ? (
        <p className="hint">You&apos;re the only member in this room, so there&apos;s nothing to collect yet. Invite classmates, then start a fresh split.</p>
      ) : e.status === "approved" &&
        (e.upi ? (
          <PayStatus
            variant="compact"
            paidAt={e.myPaidAt}
            claimedAt={e.myClaimedAt}
            rejectedAt={e.myRejectedAt}
            amount={amount}
            onPay={() => setSheet(true)}
            onUndo={async () => {
              await data.markExpensePaid(e.id, false, amount);
              reload();
            }}
            onContact={() => data.contactAdmins({ expenseId: e.id })}
          />
        ) : (
          <>
            <p className="hint">No UPI ID set for this split. Pay the moderator directly.</p>
            <PaidClaim
              paidAt={e.myPaidAt}
              claimedAt={e.myClaimedAt}
              rejectedAt={e.myRejectedAt}
              onClaim={async (paid) => {
                await data.markExpensePaid(e.id, paid, amount);
                if (paid) celebrate();
                reload();
              }}
            />
          </>
        ))}
      {e.status === "approved" && e.upi && (
        <PaymentSheet
          open={sheet}
          onClose={closeSheet}
          payee={{ name: e.upi.payeeName, upiId: e.upi.upiId, qrImageUrl: e.upi.qrImageUrl }}
          purpose={`Your share for ${e.title}`}
          note={`${e.title} ${room.name}`.slice(0, 50)}
          amount={amount}
          minAmount={e.splitAmount}
          editable
          onAmount={setAmount}
          onPaid={async () => {
            await data.markExpensePaid(e.id, true, amount);
            celebrate();
            reload();
          }}
        />
      )}

      {e.status === "approved" && isRep && !isOfflineTemp && (
        <div className="flex flex-wrap gap-2">
          {isRep && (
            <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(open === "record" ? null : "record")} aria-expanded={open === "record"}>
              Record payments
            </button>
          )}
        </div>
      )}

      {open === "record" && <RecordBox expense={e} onChanged={reload} />}

      {isAdmin && e.status === "requested" && !isOfflineTemp && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ok btn-sm" disabled={busy} onClick={() => run(() => data.decideExpense(e.id, true))}>
            Approve split
          </button>
          <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => run(() => data.decideExpense(e.id, false))}>
            Decline
          </button>
        </div>
      )}
      {isAdmin && e.status === "approved" && !isOfflineTemp && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary btn-sm" disabled={busy || unpaidOthers === 0} onClick={remindUnpaid}>
            Remind unpaid{unpaidOthers > 0 ? ` (${unpaidOthers})` : ""}
          </button>
          <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => run(() => data.closeExpense(e.id))}>
            Close collection
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-sm bg-[var(--pill-mint-bg)] px-3 py-2 text-sm font-bold text-[var(--pill-mint-ink)]">
          {notice}
        </p>
      )}
      {(isAdmin || (isRep && e.status === "requested")) &&
        (confirmDelete ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary btn-sm !border-danger !text-danger" disabled={busy} onClick={() => run(() => data.deleteExpense(e.id))}>
              Delete for good
            </button>
            <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmDelete(false)}>
              Keep
            </button>
          </div>
        ) : (
          <button type="button" className="min-h-10 self-start text-[13px] font-bold text-danger" onClick={() => setConfirmDelete(true)}>
            {isAdmin ? "Delete" : "Withdraw request"}
          </button>
        ))}
      <ErrorNote>{error}</ErrorNote>
    </article>
  );
}

function RecordBox({ expense: e, onChanged }: { expense: Expense; onChanged: () => void }) {
  const payers = useAsync(() => data.getExpensePayers(e.id), [e.id]);
  if (payers.loading) return <Loading />;
  return (
    <PayersList
      payers={payers.data ?? []}
      split={e.splitAmount}
      title={`Who paid for ${e.title}`}
      onRecord={async (userId, paid) => {
        await data.recordExpensePayment(e.id, userId, paid);
        payers.reload();
        onChanged();
      }}
    />
  );
}

function ExpenseForm({ room, memberCount, meId, onDone, onCancel }: { room: Room; memberCount: number; meId: string; onDone: () => void; onCancel: () => void }) {
  const choices = useAsync(() => data.listUpiChoices(room.id), [room.id]);
  const members = useAsync(() => data.listMembers(room.id), [room.id]);
  const [title, setTitle] = useState("");
  const [purpose, setPurpose] = useState("");
  const [total, setTotal] = useState("");
  const [upi, setUpi] = useState<string>("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A moderator can add a UPI ID (and its QR) without leaving the split form.
  const [addingUpi, setAddingUpi] = useState(false);
  const [upiDraft, setUpiDraft] = useState<UpiDraft>({ key: "new", upiId: "", payeeName: "", ownerUserId: meId, qrImageUrl: null });
  const [addedUpi, setAddedUpi] = useState<{ id: string; upiId: string; payeeName: string } | null>(null);
  const [addBusy, setAddBusy] = useState(false);
  const [upiError, setUpiError] = useState<string | null>(null);
  const totalNum = total ? Math.round(Number(total)) : null;
  const split = splitAmount(totalNum, memberCount);
  const options = [...(choices.data ?? [])];
  if (addedUpi && !options.some((c) => c.id === addedUpi.id)) options.push(addedUpi);
  const selected = upi || options[0]?.id || "";
  const owners = ownerOptions(members.data ?? [], meId);

  async function addUpi() {
    if (!upiDraftValid(upiDraft)) return setUpiError("Add a UPI ID like name@bank and the payee name.");
    setAddBusy(true);
    setUpiError(null);
    try {
      await data.addUpiAccount(room.id, {
        upiId: upiDraft.upiId.trim(),
        payeeName: upiDraft.payeeName.trim(),
        ownerUserId: upiDraft.ownerUserId,
        qrImageUrl: upiDraft.qrImageUrl,
      });
      const list = await data
        .listUpiChoices(room.id)
        .catch((): { id: string; upiId: string; payeeName: string }[] => []);
      const added = list.find((c) => c.upiId === upiDraft.upiId.trim() && c.payeeName === upiDraft.payeeName.trim());
      if (added) {
        setAddedUpi(added);
        setUpi(added.id);
      }
      setUpiDraft({ key: "new", upiId: "", payeeName: "", ownerUserId: meId, qrImageUrl: null });
      setAddingUpi(false);
      if (typeof navigator === "undefined" || navigator.onLine) {
        choices.reload();
      }
    } catch (err) {
      setUpiError(err instanceof Error ? err.message : "Couldn't add the UPI ID.");
    } finally {
      setAddBusy(false);
    }
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (!title.trim() || !totalNum || totalNum < 1) return setError("Add a title and a total.");
    setBusy(true);
    setError(null);
    try {
      await data.requestExpense(room.id, { title: title.trim(), purpose: purpose.trim() || null, totalAmount: totalNum, upiAccountId: selected || null, dueDate: due || null });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send it.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card pop-in flex flex-col gap-3" noValidate>
      <h3 className="label">New split</h3>
      <div>
        <label htmlFor="exp-title" className="label">What is it?</label>
        <input id="exp-title" className="field" maxLength={80} placeholder="Industrial visit bus, lab printouts…" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div>
        <label htmlFor="exp-purpose" className="label">Details (optional)</label>
        <input id="exp-purpose" className="field" maxLength={200} placeholder="What the money covers" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="exp-total" className="label">Total (₹)</label>
          <input id="exp-total" className="field" type="number" inputMode="numeric" min={1} value={total} onChange={(e) => setTotal(e.target.value)} aria-describedby="exp-split" />
        </div>
        <div>
          <label htmlFor="exp-due" className="label">Due date (optional)</label>
          <input id="exp-due" className="field" type="date" min={todayIST()} value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
      </div>
      {memberCount <= 1 && (
        <p role="alert" className="rounded-sm bg-[var(--pill-pink-bg)] px-3 py-2 text-sm font-bold text-[var(--pill-pink-ink)]">
          You&apos;re the only member in this room, so there&apos;s nobody to split with yet. Invite classmates first —
          a split now would just bill yourself.
        </p>
      )}
      <p id="exp-split" className="rounded-sm bg-[var(--pill-mint-bg)] px-3 py-2 text-sm text-[var(--pill-mint-ink)]" aria-live="polite">
        {split ? (
          <>
            Split equally: <b>{formatRupees(split)} each</b> for {memberCount} people. Nobody can pay less.
          </>
        ) : (
          "Enter the total to see each person's share."
        )}
      </p>
      <div>
        <label htmlFor="exp-upi" className="label">Collect on</label>
        <select id="exp-upi" className="field" value={selected} onChange={(e) => setUpi(e.target.value)} disabled={choices.loading}>
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.upiId} · {c.payeeName}
            </option>
          ))}
          <option value="">No UPI ID (pay the rep directly)</option>
        </select>
        {!isAdminRole(room.myRole) ? null : !addingUpi ? (
          <button type="button" className="mt-2 text-[13px] font-bold text-plum underline underline-offset-2" onClick={() => setAddingUpi(true)}>
            + Add a UPI ID or QR for this split
          </button>
        ) : (
          <div className="mt-2 flex flex-col gap-2">
            <UpiFields draft={upiDraft} onChange={setUpiDraft} owners={owners} roomId={room.id} index={options.length} onRemove={() => { setAddingUpi(false); setUpiError(null); }} />
            <button type="button" className="btn-secondary btn-sm self-start" disabled={addBusy || !upiDraftValid(upiDraft)} onClick={addUpi}>
              {addBusy ? "Adding…" : "Add UPI ID"}
            </button>
            <ErrorNote>{upiError}</ErrorNote>
          </div>
        )}
      </div>
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn" disabled={busy || memberCount <= 1}>
          {busy ? "Sending…" : isAdminRole(room.myRole) ? "Start the split" : "Send for approval"}
        </button>
        <button type="button" className="btn-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
