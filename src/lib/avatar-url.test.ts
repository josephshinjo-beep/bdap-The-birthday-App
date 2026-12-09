import { describe, expect, it } from "vitest";
import { avatarStoragePath } from "./avatar-url";

describe("avatarStoragePath", () => {
  it("extracts the stored path inside the avatars bucket", () => {
    expect(avatarStoragePath("https://abc.supabase.co/storage/v1/object/public/avatars/u-1/avatar-123.jpg")).toBe(
      "u-1/avatar-123.jpg",
    );
  });

  it("drops query params and decodes URL-encoded filenames", () => {
    expect(avatarStoragePath("https://x.co/storage/v1/object/public/avatars/u%201/pic%201.png?v=2")).toBe(
      "u 1/pic 1.png",
    );
  });

  it("ignores Google or external avatar URLs and other buckets", () => {
    expect(avatarStoragePath("https://lh3.googleusercontent.com/a/ACg8ocK123")).toBeNull();
    expect(avatarStoragePath("https://x.co/storage/v1/object/public/wish-media/u-1/1.png")).toBeNull();
    expect(avatarStoragePath("")).toBeNull();
    expect(avatarStoragePath(null)).toBeNull();
  });
});
