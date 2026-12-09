"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { ProfileForm } from "@/components/profile-form";
import { useSession } from "@/components/providers";
import { InstallCard, useInstall } from "@/components/install-prompt";
import { PushPrompt } from "@/components/push-prompt";
import { Avatar, BackLink, ErrorNote, Page } from "@/components/ui";
import { data } from "@/lib/data";
import { releaseDevice } from "@/lib/push-device";
import type { Session } from "@/lib/types";

export function MeView() {
  return <AuthGate>{(s) => <Me session={s} />}</AuthGate>;
}

function Me({ session }: { session: Session }) {
  const router = useRouter();
  const { refresh } = useSession();
  const [saved, setSaved] = useState(false);
  const p = session.profile!;

  return (
    <Page>
      <BackLink href="/rooms">My rooms</BackLink>
      <div className="card flex items-center gap-3">
        <Avatar name={p.fullName} url={p.avatarUrl} size={56} />
        <div className="min-w-0">
          <h1 className="a-h truncate text-[24px] md:text-[30px]">{p.fullName}</h1>
          <p className="hint truncate">@{p.username}{session.email && <> · {session.email}</>}</p>
        </div>
      </div>

      <InstallSection />

      <section aria-labelledby="notif" className="flex flex-col gap-2">
        <h2 id="notif" className="label">Notifications</h2>
        <PushPrompt variant="settings" />
      </section>

      <section aria-labelledby="profile" className="flex flex-col gap-2">
        <h2 id="profile" className="label">Profile</h2>
        <div>
          <ProfileForm
            initial={{ fullName: p.fullName, username: p.username, dob: p.dob }}
            lockDob
            submitLabel={saved ? "Saved ✓" : "Save changes"}
            onSaved={async () => {
              await refresh();
              setSaved(true);
              setTimeout(() => setSaved(false), 2000);
            }}
          />
        </div>
      </section>

      <DeleteAccount />

      <button
        type="button"
        className="btn-secondary mt-2"
        onClick={async () => {
          await releaseDevice();
          await data.signOut();
          await refresh();
          router.replace("/");
        }}
      >
        Log out
      </button>
    </Page>
  );
}

/** Erase the account. Payment records stay; everything personal goes. */
function DeleteAccount() {
  const router = useRouter();
  const { refresh } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // Focus starts on Cancel and returns to the button; the page behind can't scroll.
  useEffect(() => {
    if (!open) return;
    const returnTo = opener.current;
    cancelRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      returnTo?.focus();
    };
  }, [open]);

  // Escape cancels, except while the request is in flight.
  useEffect(() => {
    if (!open || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, busy]);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await data.deleteAccount();
      await releaseDevice();
      await data.signOut();
      await refresh();
      router.replace("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete your account.");
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="delete-account" className="card card-danger mt-2 flex flex-col gap-2">
      <h2 id="delete-account" className="label !text-danger">
        Delete account
      </h2>
      <p className="text-[13px]">
        Deleting your account permanently removes your profile, birthday, notes, photos, room memberships, votes,
        notifications, and linked devices. This can&apos;t be undone.
      </p>
      <p className="text-[13px]">
        Payment records stay with each room, showing only the amount and date, with no personal details, so collection
        totals remain accurate.
      </p>
      <button
        ref={opener}
        type="button"
        className="btn-secondary btn-sm self-start !border-danger !text-danger"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Delete my account
      </button>

      {open && (
        <div className="pay-scrim" onClick={() => !busy && setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-delete-title"
            aria-describedby="confirm-delete-body"
            className="pay-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col gap-3 p-5">
              <h3 id="confirm-delete-title" className="a-h text-[20px]">
                Delete your account?
              </h3>
              <p id="confirm-delete-body" className="text-sm text-muted">
                This will permanently erase your data. You won&apos;t be able to recover it or log back in to this
                account.
              </p>
              <ErrorNote>{error}</ErrorNote>
              <div className="flex flex-wrap gap-2">
                <button
                  ref={cancelRef}
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={busy}
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm !border-danger !text-danger"
                  disabled={busy}
                  onClick={remove}
                >
                  {busy ? "Deleting…" : "Yes, delete my account"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/** "App" section: nothing at all once bdap is installed on this device. */
function InstallSection() {
  const { mode } = useInstall();
  if (mode === "installed") return null;
  return (
    <section aria-labelledby="install" className="flex flex-col gap-2">
      <h2 id="install" className="label">App</h2>
      <InstallCard />
    </section>
  );
}
