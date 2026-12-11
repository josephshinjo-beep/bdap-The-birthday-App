import { describe, expect, it } from "vitest";
import { qrStoragePath } from "./qr-url";

describe("qrStoragePath", () => {
  it("extracts the stored path inside the upi-qr bucket", () => {
    expect(qrStoragePath("https://abc.supabase.co/storage/v1/object/public/upi-qr/u-1/room-123.jpg")).toBe(
      "u-1/room-123.jpg",
    );
  });

  it("drops query params and decodes URL-encoded filenames", () => {
    expect(qrStoragePath("https://x.co/storage/v1/object/public/upi-qr/u%201/qr%201.png?v=2")).toBe(
      "u 1/qr 1.png",
    );
  });

  it("ignores external URLs and other buckets", () => {
    expect(qrStoragePath("https://example.com/qr.png")).toBeNull();
    expect(qrStoragePath("https://x.co/storage/v1/object/public/avatars/u-1/1.png")).toBeNull();
    expect(qrStoragePath("")).toBeNull();
    expect(qrStoragePath(null)).toBeNull();
  });
});
