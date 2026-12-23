"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AuthGate } from "@/components/auth-gate";
import { AvatarEditor } from "@/components/avatar-editor";
import { ProfileForm } from "@/components/profile-form";
import { useSession } from "@/components/providers";
import { InstallCard, useInstall } from "@/components/install-prompt";
import { PushPrompt } from "@/components/push-prompt";
import { BackLink, ErrorNote, MemberBannerStrip, Page, SyncBadge } from "@/components/ui";
import { MEMBER_BANNER_TEMPLATES, type BannerThemeId } from "@/lib/member-banners";
import { CalendarIcon, ChevronIcon } from "@/components/icons";
import { data } from "@/lib/data";
import { useSyncScope } from "@/lib/offline-outbox";
import { releaseDevice } from "@/lib/push-device";
import { CONTACT_EMAILS, SUPPORT_EMAIL } from "@/lib/site";
import { APP_VERSION_LABEL } from "@/lib/version";
import { useAsync } from "@/lib/use-async";
import { formatMemoryDate } from "@/lib/wishes-calendar";
import type { Session } from "@/lib/types";

export function MeView() {
  return <AuthGate>{(s) => <Me session={s} />}</AuthGate>;
}

function Me({ session }: { session: Session }) {
  const router = useRouter();
  const { refresh } = useSession();
  const [saved, setSaved] = useState(false);
  const [bannerOpen, setBannerOpen] = useState(false);
  const p = session.profile!;
  const profileSyncing = useSyncScope("profile");
  const updateStatus = useAsync(() => data.profileUpdateStatus(), [session.userId]);
  const pastWalls = useAsync(() => data.myBirthdayWalls(), [session.userId]);
  const myMemories = (pastWalls.data ?? []).filter((w) => w.wishCount > 0);

  return (
    <Page>
      <BackLink href="/rooms">My rooms</BackLink>
      <div className="card flex flex-col gap-3.5">
        {p.bannerTheme ? (
          <MemberBannerStrip
            name={p.fullName}
            url={p.avatarUrl}
            bannerTheme={p.bannerTheme}
            heading
            sub={<>@{p.username}{session.email && <> · {session.email}</>}</>}
            avatar={<AvatarEditor name={p.fullName} url={p.avatarUrl} onChange={refresh} fill />}
          />
        ) : (
          <div className="flex items-center gap-3.5">
            <AvatarEditor name={p.fullName} url={p.avatarUrl} onChange={refresh} />
            <div className="min-w-0">
              <h1 className="a-h truncate text-[24px] md:text-[30px]">{p.fullName}</h1>
              <p className="hint truncate">@{p.username}{session.email && <> · {session.email}</>}</p>
            </div>
          </div>
        )}
        {p.bannerTheme && (
          <button
            type="button"
            className="btn-secondary w-full"
            aria-haspopup="dialog"
            onClick={() => setBannerOpen(true)}
          >
            Change banner
          </button>
        )}
      </div>

      <InstallSection />

      <section aria-labelledby="notif" className="flex flex-col gap-2">
        <h2 id="notif" className="label">Notifications</h2>
        <PushPrompt variant="settings" />
      </section>

      <section aria-labelledby="profile" className={`flex flex-col gap-2 ${profileSyncing ? "sync-pending" : ""}`}>
        <div className="flex items-center justify-between gap-2">
          <h2 id="profile" className="label">Profile</h2>
          <SyncBadge active={profileSyncing} label="Saving when online" />
        </div>
        <div>
          <ProfileForm
            initial={{ fullName: p.fullName, username: p.username, dob: p.dob }}
            lockDob
            updateStatus={updateStatus.data}
            submitLabel={saved ? "Saved ✓" : "Save changes"}
            onSaved={async () => {
              await refresh();
              updateStatus.reload();
              setSaved(true);
              setTimeout(() => setSaved(false), 2000);
            }}
          />
        </div>
      </section>

      {bannerOpen && p.bannerTheme && (
        <ChangeBannerSheet onClose={() => setBannerOpen(false)}>
          <BannerPicker current={p.bannerTheme} onPicked={refresh} />
        </ChangeBannerSheet>
      )}

      {myMemories.length > 0 && (
        <section aria-labelledby="my-memories" className="flex flex-col gap-2">
          <h2 id="my-memories" className="label flex items-center gap-1.5">
            <CalendarIcon className="text-[14px]" /> Past birthday walls
          </h2>
          <ul className="card dashed-list py-0">
            {myMemories.map((w) => (
              <li key={w.celebrationId} className="py-2.5">
                <Link
                  href={`/rooms/${w.roomId}/wall/${w.celebrationId}`}
                  className="flex items-center justify-between gap-2 text-left transition-colors hover:text-accent"
                >
                  <span className="min-w-0">
                    <b className="block truncate text-sm text-plum">{w.roomName}</b>
                    <span className="text-xs text-muted">
                      {formatMemoryDate(w.date)} · {w.wishCount} {w.wishCount === 1 ? "wish" : "wishes"}
                    </span>
                  </span>
                  <ChevronIcon className="shrink-0 text-xl text-muted" />
                </Link>
              </li>
            ))}
          </ul>
          <p className="hint text-[11px]">Photos stay for 1.5 years after each birthday. Written wishes stay.</p>
        </section>
      )}

      <ChangePassword />

      <DeleteAccount />

      <button
        type="button"
        className="btn-secondary mt-2"
        onClick={async () => {
          await releaseDevice();
          await data.signOut();
          await refresh();
          router.replace("/login");
        }}
      >
        Log out
      </button>

      <SupportSection />

      <p className="pb-2 text-center text-[11px] text-muted">
        bdap {APP_VERSION_LABEL} · Updates automatically
      </p>
    </Page>
  );
}

/**
 * Change banner bottom sheet: banner chooser only, opened from the
 * Change banner button on the profile header card.
 */
function ChangeBannerSheet({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  // Focus starts on Done; the page behind can't scroll; Escape closes.
  useEffect(() => {
    closeRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div className="pay-scrim" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-banner-title"
        className="pay-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1.5 w-12 rounded-full bg-line" aria-hidden="true" />
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 id="change-banner-title" className="a-h text-[20px]">
              Change banner
            </h2>
            <button ref={closeRef} type="button" className="btn-secondary btn-sm" onClick={onClose}>
              Done
            </button>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * Template picker inside the Change banner sheet. Only rendered for accounts enabled in the
 * database (profiles.banner_theme set) — everyone else never sees it.
 */
function BannerPicker({ current, onPicked }: { current: BannerThemeId; onPicked: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [custom, setCustom] = useState<{ id: BannerThemeId; label: string; image: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    data
      .listCustomBanners()
      .then((rows) => {
        if (!cancelled) setCustom(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function pick(id: BannerThemeId) {
    if (busy || id === current) return;
    setBusy(id);
    setError(null);
    try {
      await data.updateBannerTheme(id);
      await onPicked();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't switch your banner.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="banner-sec" className="flex flex-col gap-2">
      <h2 id="banner-sec" className="label">
        Profile banner
      </h2>
      <p className="hint -mt-1">Tap a banner — it saves instantly and shows on your profile and wherever your name appears.</p>
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-col gap-2.5" role="group" aria-label="Banner templates">
        {[...MEMBER_BANNER_TEMPLATES, ...custom].map((t) => {
          const selected = t.id === current;
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={selected}
              disabled={busy !== null}
              onClick={() => void pick(t.id)}
              className={`flex flex-col gap-1.5 rounded-[18px] border p-2 text-left transition-all ${
                selected
                  ? "border-2 border-accent bg-surface shadow-[0_8px_24px_-12px_var(--accent)]"
                  : "border-line bg-surface-2/60 hover:bg-surface active:scale-[0.99]"
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={t.image} alt="" decoding="async" className="pointer-events-none block h-auto w-full select-none rounded-[12px] bg-[#211924]" />
              <span className="flex items-center justify-between gap-2 px-0.5">
                <b className="text-sm text-plum">{t.label}</b>
                {busy === t.id ? <span className="text-xs font-bold text-muted">Switching…</span> : selected ? <span className="pill pill-mint">Current</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    </section>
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
      router.replace("/login");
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

/** Links to the dedicated password change page (current-password + rate limit + forgot link). */
function ChangePassword() {
  return (
    <section aria-labelledby="password-sec" className="card flex items-center justify-between gap-2">
      <div>
        <h2 id="password-sec" className="label">Password</h2>
        <p className="hint">Update or reset your login password.</p>
      </div>
      <Link href="/me/password" className="btn-secondary btn-sm shrink-0">
        Change password
      </Link>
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
