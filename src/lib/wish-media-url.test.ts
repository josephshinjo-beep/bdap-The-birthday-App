import { describe, expect, it } from "vitest";
import { wishMediaPath } from "./wish-media-url";

describe("wishMediaPath", () => {
  it("finds the stored path in a public bucket URL", () => {
    expect(wishMediaPath("https://abc.supabase.co/storage/v1/object/public/wish-media/u-1/cel-123.jpg")).toBe("u-1/cel-123.jpg");
  });

  it("drops query strings and decodes escaped names", () => {
    expect(wishMediaPath("https://x.co/storage/v1/object/public/wish-media/u%201/a%20b.png?token=1")).toBe("u 1/a b.png");
  });

  it("ignores URLs from other buckets or hosts", () => {
    expect(wishMediaPath("https://x.co/storage/v1/object/public/upi-qr/u/1.png")).toBeNull();
    expect(wishMediaPath("https://example.com/u/1.png")).toBeNull();
    expect(wishMediaPath("")).toBeNull();
  });

  it("returns null when the bucket segment is empty", () => {
    expect(wishMediaPath("https://x.co/storage/v1/object/public/wish-media/")).toBeNull();
  });
});
