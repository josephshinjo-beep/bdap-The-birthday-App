import { describe, expect, it } from "vitest";
import { isAllowedMediaPath, mediaUrl, toProxyMediaUrl } from "./media-url";

describe("mediaUrl", () => {
  it("builds a clean /media proxy URL", () => {
    expect(mediaUrl("upi-qr", "u-1/room-1.jpg")).toBe("/media/upi-qr/u-1/room-1.jpg");
    expect(mediaUrl("wish-media", "/u-1/cel-1.png")).toBe("/media/wish-media/u-1/cel-1.png");
  });
});

describe("isAllowedMediaPath", () => {
  const uid = "f5a430ed-96c7-43d7-bb3c-424b72941a20";

  it("accepts valid bucket + UUID folder + image filename", () => {
    expect(isAllowedMediaPath("upi-qr", `${uid}/room-123.jpg`)).toBe(true);
    expect(isAllowedMediaPath("wish-media", `${uid}/cel-abc.png`)).toBe(true);
    expect(isAllowedMediaPath("avatars", `${uid}/avatar-1.webp`)).toBe(true);
  });

  it("rejects unknown buckets, traversal, non-UUID folders, and non-image extensions", () => {
    expect(isAllowedMediaPath("other", `${uid}/a.jpg`)).toBe(false);
    expect(isAllowedMediaPath("upi-qr", `${uid}/../a.jpg`)).toBe(false);
    expect(isAllowedMediaPath("upi-qr", "not-a-uuid/a.jpg")).toBe(false);
    expect(isAllowedMediaPath("upi-qr", `${uid}/a.svg`)).toBe(false);
    expect(isAllowedMediaPath("upi-qr", `${uid}/sub/a.jpg`)).toBe(false);
  });
});

describe("toProxyMediaUrl", () => {
  it("rewrites legacy Supabase public storage URLs to /media", () => {
    expect(
      toProxyMediaUrl(
        "https://wxdnzxvxjoegpcczslgr.supabase.co/storage/v1/object/public/upi-qr/f5a430ed-96c7-43d7-bb3c-424b72941a20/qr.jpg?t=1",
      ),
    ).toBe("/media/upi-qr/f5a430ed-96c7-43d7-bb3c-424b72941a20/qr.jpg");
  });

  it("leaves already-proxied URLs, Google avatars, and null untouched", () => {
    expect(toProxyMediaUrl("/media/avatars/u/1.png")).toBe("/media/avatars/u/1.png");
    expect(toProxyMediaUrl("https://lh3.googleusercontent.com/a/ACg8ocK123")).toBe(
      "https://lh3.googleusercontent.com/a/ACg8ocK123",
    );
    expect(toProxyMediaUrl(null)).toBeNull();
  });
});
