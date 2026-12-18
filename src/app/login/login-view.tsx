"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useSession } from "@/components/providers";
import { Turnstile } from "@/components/turnstile";
import { ErrorNote, Page } from "@/components/ui";
import { GiftArt } from "@/components/gift";
import { data, dataMode } from "@/lib/data";
import { DEMO_USERS, setDemoUser, type DemoUserId } from "@/lib/data/mock";
import { isValidEmail } from "@/lib/password";
import { safeNext } from "@/lib/safe-next";

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const RESEND_COOLDOWN_SECONDS = 60;

type Step = "email" | "password" | "sent" | "forgot" | "forgot_sent";

const URL_ERROR: Record<string, string> = {
  check: "The quick check expired. Please tick it again, then continue.",
  link: "That email link expired or was already used. Enter your email to get a new one.",
};

export function LoginView() {
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const router = useRouter();
  const { session, loading, refresh } = useSession();

  const ids = { email: useId(), pass: useId() };
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [token, setToken] = useState<string | null>(null);
  const [turnstileKey, setTurnstileKey] = useState(0);
  const urlErr = params.get("error");
  const [error, setError] = useState<string | null>(urlErr ? URL_ERROR[urlErr] ?? "Sign-in didn't finish. Please try again." : null);

  function resetTurnstile() {
    setToken(null);
    setTurnstileKey((k) => k + 1);
  }

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  useEffect(() => {
    if (loading || !session) return;
    router.replace(session.profile ? next : `/onboarding?next=${encodeURIComponent(next)}`);
  }, [loading, session, next, router]);

  function normalizedEmail() {
    return email.trim().toLowerCase();
  }

  async function submitEmail(e?: React.FormEvent) {
    e?.preventDefault();
    const target = normalizedEmail();
    if (!isValidEmail(target)) return setError("Enter a valid email address.");
    if (TURNSTILE_SITE_KEY && !token && step === "email") {
      return setError("Please finish the quick check below, then continue.");
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/email/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: target, next, token: token ?? "" }),
      });
      const body = (await res.json().catch(() => null)) as { status?: string; error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? "Couldn't continue with that email.");
      if (body?.status === "password") {
        setPassword("");
        resetTurnstile();
        setStep("password");
      } else {
        setResendCooldown(RESEND_COOLDOWN_SECONDS);
        setStep("sent");
      }
    } catch (err) {
      resetTurnstile();
      setError(err instanceof Error ? err.message : "Couldn't check your email.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return setError("Enter your password.");
    if (TURNSTILE_SITE_KEY && !token) {
      return setError("Please finish the quick check below, then try again.");
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/email/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail(), password, next, token: token ?? "" }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; redirectTo?: string; error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? "Wrong password. Try again.");
      await refresh();
      router.replace(body?.redirectTo ?? next);
    } catch (err) {
      resetTurnstile();
      setError(err instanceof Error ? err.message : "Couldn't log you in.");
      setBusy(false);
    }
  }

  async function sendResetLink() {
    if (TURNSTILE_SITE_KEY && !token) {
      return setError("Please finish the quick check below, then try again.");
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/email/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail(), next, token: token ?? "" }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? "Couldn't send the reset link.");
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setStep("forgot_sent");
    } catch (err) {
      resetTurnstile();
      setError(err instanceof Error ? err.message : "Couldn't send the reset link.");
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    if (TURNSTILE_SITE_KEY) {
      if (!token) return setError("Please finish the quick check below, then try again.");
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/auth/google", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? "The quick check didn't pass. Please try again.");
        }
      } catch (e) {
        resetTurnstile();
        setError(e instanceof Error ? e.message : "Could not start Google sign-in.");
        setBusy(false);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await data.signInWithGoogle(next);
    } catch (e) {
      resetTurnstile();
      setError(e instanceof Error ? e.message : "Could not start Google sign-in.");
      setBusy(false);
    }
  }

  function resetToEmail() {
    setStep("email");
    setPassword("");
    setResendCooldown(0);
    setError(null);
    resetTurnstile();
  }

  return (
    <Page narrow>
      <div className="card enter mt-4 flex flex-col items-center gap-1 p-6 text-center">
        <div className="float">
          <GiftArt size={110} />
        </div>

        {step === "email" && (
          <>
            <h1 className="a-h mt-3">
              Log in to <span className="hl">bdap</span>
            </h1>
            <p className="a-sub">Enter your email to get started or sign back in.</p>

            <form onSubmit={submitEmail} className="mt-4 flex w-full flex-col gap-3 text-left" noValidate>
              <div>
                <label htmlFor={ids.email} className="label">Email</label>
                <input
                  id={ids.email}
                  type="email"
                  className="field"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="you@college.edu"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <button type="submit" className="btn w-full" disabled={busy}>
                {busy ? "Checking…" : "Continue with email"}
              </button>
            </form>

            <div className="my-3 flex w-full items-center gap-3 text-xs font-bold uppercase tracking-wider text-muted">
              <span className="h-px flex-1 bg-line" />
              or
              <span className="h-px flex-1 bg-line" />
            </div>

            <button type="button" onClick={google} disabled={busy} className="btn-secondary w-full">
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 48 48">
                <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
                <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
                <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
                <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
              </svg>
              {busy ? "Opening Google…" : "Continue with Google"}
            </button>
          </>
        )}

        {step === "password" && (
          <>
            <h1 className="a-h mt-3">Welcome back</h1>
            <p className="a-sub">{normalizedEmail()}</p>

            <form onSubmit={submitPassword} className="mt-4 flex w-full flex-col gap-3 text-left" noValidate>
              <input
                type="email"
                name="email"
                autoComplete="username"
                value={normalizedEmail()}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                className="sr-only"
              />
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor={ids.pass} className="label">Password</label>
                  <button type="button" className="text-xs font-bold text-plum" onClick={() => setShowPass((s) => !s)}>
                    {showPass ? "Hide" : "Show"}
                  </button>
                </div>
                <input
                  id={ids.pass}
                  type={showPass ? "text" : "password"}
                  className="field"
                  autoComplete="current-password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <button type="submit" className="btn w-full" disabled={busy}>
                {busy ? "Logging in…" : "Log in"}
              </button>
              <button
                type="button"
                className="self-center text-xs font-bold text-plum hover:underline"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  resetTurnstile();
                  setStep("forgot");
                }}
              >
                Forgot password?
              </button>
            </form>

            <button type="button" className="mt-3 text-xs font-bold text-muted hover:text-plum" onClick={resetToEmail}>
              Use a different email
            </button>
          </>
        )}

        {step === "sent" && (
          <>
            <span className="pill pill-mint mt-3">Check your email</span>
            <h1 className="a-h mt-2">Verify your email</h1>
            <p className="a-sub">
              We sent a magic link to <b className="text-plum">{normalizedEmail()}</b>. Click the button inside to verify your email and set your password.
            </p>
            <button type="button" className="btn-secondary mt-4 w-full" disabled={busy || resendCooldown > 0} onClick={() => void submitEmail()}>
              {busy ? "Sending…" : resendCooldown > 0 ? `Resend magic link in ${resendCooldown}s` : "Resend magic link"}
            </button>
            <button type="button" className="mt-3 text-xs font-bold text-muted hover:text-plum" onClick={resetToEmail}>
              Use a different email
            </button>
          </>
        )}

        {step === "forgot" && (
          <>
            <h1 className="a-h mt-3">Reset your password</h1>
            <p className="a-sub">
              We&apos;ll send a magic link to <b className="text-plum">{normalizedEmail()}</b> so you can change your password (or choose to change it later).
            </p>
            <button type="button" className="btn mt-4 w-full" disabled={busy || resendCooldown > 0} onClick={sendResetLink}>
              {busy ? "Sending link…" : resendCooldown > 0 ? `Send magic link in ${resendCooldown}s` : "Send magic link"}
            </button>
            <button
              type="button"
              className="mt-3 text-xs font-bold text-muted hover:text-plum"
              onClick={() => {
                setError(null);
                resetTurnstile();
                setStep("password");
              }}
            >
              Back to password
            </button>
          </>
        )}

        {step === "forgot_sent" && (
          <>
            <span className="pill pill-mint mt-3">Check your email</span>
            <h1 className="a-h mt-2">Reset link sent</h1>
            <p className="a-sub">
              Click the button in the email sent to <b className="text-plum">{normalizedEmail()}</b> to verify and set a new password (or change it later).
            </p>
            <button type="button" className="btn-secondary mt-4 w-full" disabled={busy || resendCooldown > 0} onClick={sendResetLink}>
              {busy ? "Sending…" : resendCooldown > 0 ? `Resend magic link in ${resendCooldown}s` : "Resend magic link"}
            </button>
            <button
              type="button"
              className="mt-3 text-xs font-bold text-muted hover:text-plum"
              onClick={() => {
                setError(null);
                resetTurnstile();
                setStep("password");
              }}
            >
              Back to password
            </button>
          </>
        )}

        {TURNSTILE_SITE_KEY && (step === "email" || step === "password" || step === "forgot") && (
          <div className="mt-3 w-full">
            <Turnstile key={turnstileKey} siteKey={TURNSTILE_SITE_KEY} onToken={setToken} />
          </div>
        )}
        <ErrorNote>{error}</ErrorNote>
      </div>

      {dataMode === "mock" && (
        <section aria-labelledby="demo" className="card">
          <h2 id="demo" className="label">Demo mode</h2>
          <p className="a-sub mt-1">Supabase isn&apos;t connected yet, so pick a sample user.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {DEMO_USERS.map((u) => (
              <button key={u.id} type="button" className="btn-secondary h-auto flex-col !items-start py-2 text-left" onClick={() => setDemoUser(u.id as DemoUserId)}>
                <span>{u.label}</span>
                <span className="text-xs font-medium text-muted">{u.hint}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </Page>
  );
}
