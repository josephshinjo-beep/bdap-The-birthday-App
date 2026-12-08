import { afterEach, describe, expect, it } from "vitest";
import { AUTH_PASS_TTL_SECONDS, authPassRequired, hasAuthPass, issueAuthPass } from "./auth-pass";

const SECRET = "turnstile-test-secret";
const SITE_KEY = "1x00000000000000000000AA";

afterEach(() => {
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
});

describe("auth pass", () => {
  it("does nothing when Turnstile isn't configured", () => {
    expect(authPassRequired()).toBe(false);
    expect(issueAuthPass()).toBeNull();
    expect(hasAuthPass(null)).toBe(true);
  });

  it("does not gate sign-in when only the secret is set", () => {
    process.env.TURNSTILE_SECRET_KEY = SECRET;
    expect(authPassRequired()).toBe(false);
    expect(issueAuthPass()).toBeNull();
    expect(hasAuthPass(null)).toBe(true);
  });

  it("accepts a freshly issued pass", () => {
    process.env.TURNSTILE_SECRET_KEY = SECRET;
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = SITE_KEY;
    const pass = issueAuthPass(1_000)!;
    expect(pass.maxAge).toBe(AUTH_PASS_TTL_SECONDS);
    expect(authPassRequired()).toBe(true);
    expect(hasAuthPass(pass.value, 1_000)).toBe(true);
  });

  it("rejects a missing, tampered or expired pass", () => {
    process.env.TURNSTILE_SECRET_KEY = SECRET;
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = SITE_KEY;
    const pass = issueAuthPass(1_000)!;
    const tampered = pass.value.slice(0, -1) + (pass.value.endsWith("0") ? "1" : "0");
    expect(hasAuthPass(undefined, 1_000)).toBe(false);
    expect(hasAuthPass(tampered, 1_000)).toBe(false);
    expect(hasAuthPass(pass.value, 1_000 + AUTH_PASS_TTL_SECONDS * 1000 + 1)).toBe(false);
    expect(hasAuthPass(`${Date.now() + 60_000}.deadbeef`, 1_000)).toBe(false);
  });

  it("rejects a pass signed with a different secret", () => {
    process.env.TURNSTILE_SECRET_KEY = SECRET;
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = SITE_KEY;
    const pass = issueAuthPass(1_000)!;
    process.env.TURNSTILE_SECRET_KEY = "somebody-elses-secret";
    expect(hasAuthPass(pass.value, 1_000)).toBe(false);
  });
});
