import { describe, expect, it } from "vitest";
import { checkPassword, isValidEmail, passwordError } from "./password";

describe("checkPassword", () => {
  it("accepts a strong password meeting every rule", () => {
    const res = checkPassword("Bdap@2026!");
    expect(res.ok).toBe(true);
    expect(res.label).toBe("Good");
    expect(checkPassword("Bdap@2026!Extra").label).toBe("Strong");
    expect(passwordError("Bdap@2026!")).toBeNull();
  });

  it("rejects weak or incomplete passwords", () => {
    expect(checkPassword("short").ok).toBe(false);
    expect(checkPassword("alllowercase1!").ok).toBe(false);
    expect(checkPassword("ALLUPPERCASE1!").ok).toBe(false);
    expect(checkPassword("NoNumbersHere!").ok).toBe(false);
    expect(checkPassword("NoSymbols123").ok).toBe(false);
    expect(passwordError("NoSymbols123")).toContain("symbol");
  });
});

describe("isValidEmail", () => {
  it("accepts normal emails and rejects invalid ones", () => {
    expect(isValidEmail("student@college.edu")).toBe(true);
    expect(isValidEmail("not-an-email")).toBe(false);
    expect(isValidEmail("a@b")).toBe(false);
  });
});
