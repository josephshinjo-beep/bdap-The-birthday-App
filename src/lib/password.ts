// Password strength checks shared between the browser form and server handlers.

export interface PasswordRule {
  id: string;
  label: string;
  met: boolean;
}

export interface PasswordCheck {
  ok: boolean;
  score: number;
  label: "Weak" | "Fair" | "Good" | "Strong";
  rules: PasswordRule[];
}

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export function checkPassword(password: string): PasswordCheck {
  const rules: PasswordRule[] = [
    { id: "len", label: `At least ${PASSWORD_MIN} characters`, met: password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX },
    { id: "upper", label: "One uppercase letter (A–Z)", met: /[A-Z]/.test(password) },
    { id: "lower", label: "One lowercase letter (a–z)", met: /[a-z]/.test(password) },
    { id: "num", label: "One number (0–9)", met: /[0-9]/.test(password) },
    { id: "sym", label: "One symbol (!@#$…)", met: /[^A-Za-z0-9\s]/.test(password) },
  ];
  const score = rules.filter((r) => r.met).length;
  const ok = score === rules.length;
  const label = ok ? (password.length >= 12 ? "Strong" : "Good") : score >= 3 ? "Fair" : "Weak";
  return { ok, score, label, rules };
}

export function passwordError(password: string): string | null {
  if (!password) return "Enter a password.";
  if (password.length > PASSWORD_MAX) return `Keep your password under ${PASSWORD_MAX} characters.`;
  const check = checkPassword(password);
  if (check.ok) return null;
  const missing = check.rules.filter((r) => !r.met).map((r) => r.label.toLowerCase());
  return `Needs ${missing.join(", ")}.`;
}

export function isValidEmail(email: string): boolean {
  const v = email.trim().toLowerCase();
  return v.length >= 3 && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}
