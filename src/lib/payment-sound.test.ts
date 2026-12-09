import { describe, expect, it } from "vitest";
import { playPaymentSound } from "./payment-sound";

describe("payment sound", () => {
  it("stays silent (and safe) without a browser", () => {
    // Server render / tests have no window: the helper must never throw.
    expect(() => playPaymentSound()).not.toThrow();
  });
});
