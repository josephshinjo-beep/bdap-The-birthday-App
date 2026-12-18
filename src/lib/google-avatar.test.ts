import { describe, expect, it } from "vitest";
import { googleAvatarFromMetadata, isAllowedAvatarUrl, isGoogleAvatarUrl } from "./google-avatar";

describe("isGoogleAvatarUrl", () => {
  it("accepts https lh3.googleusercontent.com URLs", () => {
    expect(isGoogleAvatarUrl("https://lh3.googleusercontent.com/a/ACg8ocK123=s96-c")).toBe(true);
  });

  it("rejects other hosts and lookalikes", () => {
    expect(isGoogleAvatarUrl("https://lh4.googleusercontent.com/a/x")).toBe(false);
    expect(isGoogleAvatarUrl("https://lh3.googleusercontent.com.evil.example/a/x")).toBe(false);
    expect(isGoogleAvatarUrl("https://evil.example/lh3.googleusercontent.com/a/x")).toBe(false);
    expect(isGoogleAvatarUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
  });

  it("rejects http, credentials, custom ports, and non-strings", () => {
    expect(isGoogleAvatarUrl("http://lh3.googleusercontent.com/a/x")).toBe(false);
    expect(isGoogleAvatarUrl("https://user:pass@lh3.googleusercontent.com/a/x")).toBe(false);
    expect(isGoogleAvatarUrl("https://lh3.googleusercontent.com:8443/a/x")).toBe(false);
    expect(isGoogleAvatarUrl("javascript:alert(1)")).toBe(false);
    expect(isGoogleAvatarUrl("")).toBe(false);
    expect(isGoogleAvatarUrl(null)).toBe(false);
    expect(isGoogleAvatarUrl(undefined)).toBe(false);
    expect(isGoogleAvatarUrl(42)).toBe(false);
  });
});

describe("googleAvatarFromMetadata", () => {
  it("prefers avatar_url, falls back to picture", () => {
    expect(
      googleAvatarFromMetadata({
        avatar_url: "https://lh3.googleusercontent.com/a/one",
        picture: "https://lh3.googleusercontent.com/a/two",
      }),
    ).toBe("https://lh3.googleusercontent.com/a/one");
    expect(googleAvatarFromMetadata({ picture: "https://lh3.googleusercontent.com/a/two" })).toBe(
      "https://lh3.googleusercontent.com/a/two",
    );
  });

  it("skips invalid values and empty metadata", () => {
    expect(
      googleAvatarFromMetadata({
        avatar_url: "https://evil.example/x.png",
        picture: "https://lh3.googleusercontent.com/a/ok",
      }),
    ).toBe("https://lh3.googleusercontent.com/a/ok");
    expect(googleAvatarFromMetadata({})).toBeNull();
    expect(googleAvatarFromMetadata(null)).toBeNull();
    expect(googleAvatarFromMetadata(undefined)).toBeNull();
  });
});

describe("isAllowedAvatarUrl", () => {
  const uid = "f5a430ed-96c7-43d7-bb3c-424b72941a20";

  it("accepts uploaded avatars and Google photo URLs", () => {
    expect(isAllowedAvatarUrl(`/media/avatars/${uid}/avatar-1.png`)).toBe(true);
    expect(isAllowedAvatarUrl("https://lh3.googleusercontent.com/a/ACg8ocK123=s96-c")).toBe(true);
  });

  it("rejects other buckets, external hosts, and unsafe schemes", () => {
    expect(isAllowedAvatarUrl(`/media/wish-media/${uid}/cel-1.png`)).toBe(false);
    expect(isAllowedAvatarUrl(`/media/upi-qr/${uid}/qr.png`)).toBe(false);
    expect(isAllowedAvatarUrl("https://evil.example/pixel.png")).toBe(false);
    expect(isAllowedAvatarUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedAvatarUrl(null)).toBe(false);
    expect(isAllowedAvatarUrl(undefined)).toBe(false);
  });
});
