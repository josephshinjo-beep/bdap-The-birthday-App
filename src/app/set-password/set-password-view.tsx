"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { PasswordFields } from "@/components/password-fields";
import { useSession } from "@/components/providers";
import { ErrorNote, Page } from "@/components/ui";
import { dataMode } from "@/lib/data";
import { checkPassword, passwordError } from "@/lib/password";
import { safeNext } from "@/lib/safe-next";
import { getBrowserSupabase } from "@/lib/supabase/client";
import type { Session } from "@/lib/types";

export function SetPasswordView() {
  return <AuthGate needProfile={false}>{(s) => <SetPassword session={s} />}</AuthGate>;
}

function SetPassword({ session }: { session: Session }) {
  const router = useRouter();
  const params = useSearchParams();
  const mode = params.get("mode") === "reset" ? "reset" : "setup";
  const next = safeNext(params.get("next"));
  const { refresh } = useSession();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = checkPassword(password);
  const canSubmit = check.ok && password === confirm && !saving;

  function destination() {
    return session.profile ? next : `/onboarding?next=${encodeURIComponent(next)}`;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = passwordError(password);
    if (problem) return setError(problem);
    if (password !== confirm) return setError("Passwords don't match.");

    setSaving(true);
    setError(null);
    try {
      if (dataMode !== "mock") {
        const { error: updateErr } = await getBrowserSupabase().auth.updateUser({ password });
        if (updateErr) throw new Error("Couldn't save your password. Try again.");
      }
      await refresh();
      router.replace(destination());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save your password. Try again.");
      setSaving(false);
    }
  }

  return (
    <Page narrow>
      <div className="card enter mt-4 flex flex-col gap-3 p-6">
        <span className="pill pill-mint self-start">Email verified ✓</span>
        <h1 className="a-h">
          {mode === "reset" ? (
            <>
              Choose a <span className="hl">new password</span>
            </>
          ) : (
            <>
              Create a <span className="hl">password</span>
            </>
          )}
        </h1>
        <p className="a-sub -mt-1">
          {mode === "reset"
            ? "Pick a strong password for next time you log in."
            : "You're verified! Set a strong password to finish logging in."}
        </p>

        <form onSubmit={submit} className="flex flex-col gap-3.5" noValidate>
          <PasswordFields
            password={password}
            confirm={confirm}
            onPassword={setPassword}
            onConfirm={setConfirm}
            autoFocus
            label={mode === "reset" ? "New password" : "Password"}
          />
          <ErrorNote>{error}</ErrorNote>
          <button type="submit" className="btn" disabled={!canSubmit}>
            {saving ? "Saving…" : mode === "reset" ? "Save password & log in" : "Set password & log in"}
          </button>
          {mode === "reset" && (
            <button
              type="button"
              className="mx-auto text-xs font-bold text-muted underline-offset-2 hover:text-plum hover:underline"
              onClick={() => router.replace(destination())}
            >
              Change it later
            </button>
          )}
        </form>
      </div>
    </Page>
  );
}
