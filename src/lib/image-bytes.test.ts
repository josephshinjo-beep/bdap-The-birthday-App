import { describe, expect, it } from "vitest";
import { detectImageType } from "./image-bytes";

describe("detectImageType", () => {
  it("detects PNG, JPEG, and WebP from magic bytes", () => {
    expect(detectImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))).toEqual({
      mime: "image/png",
      ext: "png",
    });
    expect(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toEqual({
      mime: "image/jpeg",
      ext: "jpg",
    });
    expect(
      detectImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])),
    ).toEqual({
      mime: "image/webp",
      ext: "webp",
    });
  });

  it("rejects HTML, SVG, text, and truncated headers disguised as images", () => {
    const html = new TextEncoder().encode("<!DOCTYPE html><script>alert(1)</script>");
    const svg = new TextEncoder().encode("<svg onload=alert(1)></svg>");
    expect(detectImageType(html)).toBeNull();
    expect(detectImageType(svg)).toBeNull();
    expect(detectImageType(new Uint8Array([0x89, 0x50, 0x4e]))).toBeNull();
  });
});
