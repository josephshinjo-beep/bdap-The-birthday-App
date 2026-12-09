"use client";
import { useId, useState } from "react";
import { checkPassword, PASSWORD_MAX } from "@/lib/password";
import { ErrorNote } from "./ui";

const TONE = ["bg-danger", "bg-danger", "bg-sun", "bg-sun", "bg-mint", "bg-mint"] as const;

/** Password + confirm inputs with live strength verification. */
export function PasswordFields({
  password,
  confirm,
  onPassword,
  onConfirm,
  autoFocus = false,
  label = "Password",
}: {
  password: string;
  confirm: string;
  onPassword: (v: string) => void;
  onConfirm: (v: string) => void;
  autoFocus?: boolean;
  label?: string;
}) {
  const ids = { pass: useId(), confirm: useId(), rules: useId() };
  const [show, setShow] = useState(false);
  const check = checkPassword(password);
  const mismatch = confirm.length > 0 && confirm !== password;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor={ids.pass} className="label">{label}</label>
          <button type="button" className="text-xs font-bold text-plum" onClick={() => setShow((s) => !s)}>
            {show ? "Hide" : "Show"}
          </button>
        </div>
        <input
          id={ids.pass}
          type={show ? "text" : "password"}
          className="field"
          autoComplete="new-password"
          autoFocus={autoFocus}
          maxLength={PASSWORD_MAX}
          aria-describedby={ids.rules}
          value={password}
          onChange={(e) => onPassword(e.target.value)}
        />
        <div id={ids.rules} className="mt-2 flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <div className="grid flex-1 grid-cols-5 gap-1" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((n) => (
                <span key={n} className={`h-1.5 rounded-full ${check.score >= n ? TONE[check.score] : "bg-surface-2"}`} />
              ))}
            </div>
            {password.length > 0 && (
              <span className={`text-xs font-bold ${check.ok ? "text-ok" : "text-muted"}`}>{check.label}</span>
            )}
          </div>
          <ul className="grid gap-1 text-xs text-muted sm:grid-cols-2">
            {check.rules.map((r) => (
              <li key={r.id} className={r.met ? "font-bold text-ok" : ""}>
                <span aria-hidden="true">{r.met ? "✓" : "○"} </span>
                {r.label}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div>
        <label htmlFor={ids.confirm} className="label">Confirm password</label>
        <input
          id={ids.confirm}
          type={show ? "text" : "password"}
          className="field"
          autoComplete="new-password"
          maxLength={PASSWORD_MAX}
          aria-invalid={mismatch || undefined}
          value={confirm}
          onChange={(e) => onConfirm(e.target.value)}
        />
        {mismatch && <ErrorNote>Passwords don&apos;t match yet.</ErrorNote>}
      </div>
    </div>
  );
}
