"use client";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { PasswordFields } from "@/components/password-fields";
import { Turnstile } from "@/components/turnstile";
import { BackLink, ErrorNote, Page } from "@/components/ui";
import { dataMode } from "@/lib/data";
import { checkPassword, PASSWORD_MAX, passwordError } from "@/lib/password";
import type { Session } from "@/lib/types";

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const RESET_RESEND_SECONDS = 60;

export function PasswordChangeView() {
  return <AuthGate needProfile={false}>{(s) => <ChangePasswordScreen session={s} />}</AuthGate>;
}

function ChangePasswordScreen({ session }: { session: Session }) {
  const currentId = useId();
  const [hasPassword, setHasPassword] = useState(true);
  const [checkingStatus, setCheckingStatus] = useState(dataMode !== "mock");

  const [oldPassword, setOldPassword] = useState("");
  const [showOld, setShowOld] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [turnstileKey, setTurnstileKey] = useState(0);

  const [sendingReset, setSendingReset] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [resetCooldown, setResetCooldown] = useState(0);

  useEffect(() => {
    if (dataMode === "mock") return;
    let alive = true;
    fetch("/api/auth/email/change-password")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { hasPassword?: boolean } | null) => {
        if (!alive) return;
        if (data && typeof data.hasPassword === "boolean") {
          setHasPassword(data.hasPassword);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setCheckingStatus(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const t = setTimeout(() => setResetCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resetCooldown]);

  const check = checkPassword(newPassword);
  const canSubmit =
    !checkingStatus &&
    !saving &&
    (!hasPassword || oldPassword.length > 0) &&
    check.ok &&
    newPassword === confirm;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (hasPassword && !oldPassword) {
      return setError("Enter your current password.");
    }
    const problem = passwordError(newPassword);
    if (problem) return setError(problem);
    if (hasPassword && oldPassword === newPassword) {
      return setError("Choose a new password that's different from your current one.");
    }
    if (newPassword !== confirm) {
      return setError("Passwords don't match.");
    }
    if (hasPassword && dataMode !== "mock" && TURNSTILE_SITE_KEY && !token) {
      return setError("Please finish the quick check below, then try again.");
    }

    setSaving(true);
    try {
      if (dataMode !== "mock") {
        const res = await fetch("/api/auth/email/change-password", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ oldPassword, newPassword, token: token ?? "" }),
        });
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        if (!res.ok) {
          throw new Error(body?.error ?? "Couldn't update password. Try again.");
        }
      }
      setOldPassword("");
      setNewPassword("");
      setConfirm("");
      setHasPassword(true);
      setSaved(true);
    } catch (err) {
      setToken(null);
      setTurnstileKey((k) => k + 1);
      setError(err instanceof Error ? err.message : "Couldn't update password. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function sendForgotLink() {
    if (!session.email) {
      setError("Your account doesn't have an email address to send a reset link to.");
      return;
    }
    if (sendingReset || resetCooldown > 0) return;
    setSendingReset(true);
    setError(null);
    try {
      if (dataMode !== "mock") {
        const res = await fetch("/api/auth/email/reset", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: session.email, next: "/me" }),
        });
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        if (!res.ok) {
          throw new Error(body?.error ?? "Couldn't send the reset link.");
        }
      }
      setResetSent(true);
      setResetCooldown(RESET_RESEND_SECONDS);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the reset link.");
    } finally {
      setSendingReset(false);
    }
  }

  return (
    <Page narrow>
      <BackLink href="/me">Profile &amp; settings</BackLink>

      <div className="card enter flex flex-col gap-3 p-6">
        <h1 className="a-h">
          {hasPassword ? (
            <>
              Change <span className="hl">password</span>
            </>
          ) : (
            <>
              Set a <span className="hl">password</span>
            </>
          )}
        </h1>
        <p className="a-sub -mt-1">
          {hasPassword
            ? "Confirm your current password before choosing a new one."
            : "Set a strong password so you can also log in with your email."}
        </p>

        {saved ? (
          <div className="flex flex-col gap-3 pt-1">
            <p className="rounded-lg border border-mint/40 bg-mint/15 px-3 py-2.5 text-sm font-bold text-ink" role="status">
              Your password has been updated.
            </p>
            <div className="flex flex-wrap gap-2">
              <Link href="/me" className="btn">Back to profile</Link>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => { setSaved(false); setError(null); }}
              >
                Change again
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3.5" noValidate>
            {checkingStatus ? (
              <div className="skeleton h-12 rounded-lg" aria-hidden="true" />
            ) : hasPassword ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor={currentId} className="label">Current password</label>
                  <button type="button" className="text-xs font-bold text-plum" onClick={() => setShowOld((s) => !s)}>
                    {showOld ? "Hide" : "Show"}
                  </button>
                </div>
                <input
                  id={currentId}
                  type={showOld ? "text" : "password"}
                  className="field"
                  autoComplete="current-password"
                  autoFocus
                  maxLength={PASSWORD_MAX}
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                />
                {session.email && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      className="text-xs font-bold text-plum underline-offset-2 hover:underline disabled:text-muted disabled:no-underline"
                      disabled={sendingReset || resetCooldown > 0}
                      onClick={sendForgotLink}
                    >
                      {sendingReset
                        ? "Sending reset link…"
                        : resetCooldown > 0
                          ? `Forgot password? Resend in ${resetCooldown}s`
                          : "Forgot password?"}
                    </button>
                    {resetSent && (
                      <span className="text-xs font-bold text-ok" role="status">
                        Reset link sent to {session.email}
                      </span>
                    )}
                  </div>
                )}
              </div>
            ) : null}

            <PasswordFields
              password={newPassword}
              confirm={confirm}
              onPassword={setNewPassword}
              onConfirm={setConfirm}
              autoFocus={!hasPassword}
              label="New password"
            />

            <ErrorNote>{error}</ErrorNote>

            {hasPassword && dataMode !== "mock" && TURNSTILE_SITE_KEY && (
              <Turnstile key={turnstileKey} siteKey={TURNSTILE_SITE_KEY} onToken={setToken} />
            )}

            <button type="submit" className="btn" disabled={!canSubmit}>
              {saving ? "Updating…" : hasPassword ? "Update password" : "Save password"}
            </button>
          </form>
        )}
      </div>
    </Page>
  );
}
