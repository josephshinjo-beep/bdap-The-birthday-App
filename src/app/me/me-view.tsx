"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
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

      <DeleteAccount username={p.username} />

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
function DeleteAccount({ username }: { username: string }) {
  const router = useRouter();
  const { refresh } = useSession();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim() === username;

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
        <b>All your data is erased for good:</b> your profile and birthday, the notes and photos you added, your room
        memberships, votes, notifications and devices. Payment records stay with each room (the amount and date only,
        without your name) so their collection totals don&apos;t change. This can&apos;t be undone.
      </p>
      {open ? (
        <>
          <label htmlFor="confirm-account" className="text-[13px] font-bold">
            Type <span className="font-mono">@{username}</span> to confirm
          </label>
          <input id="confirm-account" className="field" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary btn-sm !border-danger !text-danger" disabled={!matches || busy} onClick={remove}>
              {busy ? "Deleting…" : "Delete my account forever"}
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setTyped("");
              }}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="btn-secondary btn-sm self-start !border-danger !text-danger" onClick={() => setOpen(true)}>
          Delete my account
        </button>
      )}
      <ErrorNote>{error}</ErrorNote>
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
