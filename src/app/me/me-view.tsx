"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { PasswordFields } from "@/components/password-fields";
import { ProfileForm } from "@/components/profile-form";
import { useSession } from "@/components/providers";
import { InstallCard, useInstall } from "@/components/install-prompt";
import { PushPrompt } from "@/components/push-prompt";
import { Avatar, BackLink, ErrorNote, Page } from "@/components/ui";
import { data, dataMode } from "@/lib/data";
import { checkPassword, passwordError } from "@/lib/password";
import { releaseDevice } from "@/lib/push-device";
import { CONTACT_EMAILS, SUPPORT_EMAIL } from "@/lib/site";
import { getBrowserSupabase } from "@/lib/supabase/client";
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

      <ChangePassword />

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

      <SupportSection />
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
                This will permanently erase your data. You won&apos;t be able to recover the data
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

/** Optional small password-change drawer for email accounts (or setting one later). */
function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSubmit = checkPassword(password).ok && password === confirm && !saving;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const problem = passwordError(password);
    if (problem) return setError(problem);
    if (password !== confirm) return setError("Passwords don't match.");
    setSaving(true);
    setError(null);
    try {
      if (dataMode !== "mock") {
        const { error: updateErr } = await getBrowserSupabase().auth.updateUser({ password });
        if (updateErr) throw new Error(updateErr.message);
      }
      setPassword("");
      setConfirm("");
      setOpen(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2400);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update password.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="password-sec" className="card flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 id="password-sec" className="label">Password</h2>
          <p className="hint">{saved ? "Password updated ✓" : "Set or change your email login password."}</p>
        </div>
        <button type="button" className="btn-secondary btn-sm" onClick={() => { setOpen((o) => !o); setError(null); }}>
          {open ? "Close" : "Change password"}
        </button>
      </div>
      {open && (
        <form onSubmit={save} className="mt-1 flex flex-col gap-3" noValidate>
          <PasswordFields password={password} confirm={confirm} onPassword={setPassword} onConfirm={setConfirm} label="New password" />
          <ErrorNote>{error}</ErrorNote>
          <button type="submit" className="btn btn-sm self-start" disabled={!canSubmit}>
            {saving ? "Saving…" : "Save password"}
          </button>
        </form>
      )}
    </section>
  );
}

/** Support emails and legal links inside the user's profile. */
function SupportSection() {
  return (
    <section aria-labelledby="support-sec" className="card flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 id="support-sec" className="label">Support</h2>
          <p className="hint">Need help or want to report a problem?</p>
        </div>
        <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("bdap support")}`} className="btn-secondary btn-sm shrink-0">
          Email support
        </a>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-bold text-muted">
        {[SUPPORT_EMAIL, ...CONTACT_EMAILS].map((email) => (
          <a key={email} href={`mailto:${email}`} className="underline-offset-2 hover:text-plum hover:underline">
            {email}
          </a>
        ))}
      </div>
      <div className="flex gap-4 border-t border-dashed border-line pt-2 text-xs font-bold text-muted">
        <Link href="/privacy" className="underline-offset-2 hover:text-plum hover:underline">Privacy Policy</Link>
        <Link href="/terms" className="underline-offset-2 hover:text-plum hover:underline">Terms of Service</Link>
      </div>
    </section>
  );
}
