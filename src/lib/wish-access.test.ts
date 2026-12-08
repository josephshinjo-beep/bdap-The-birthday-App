import { describe, expect, it } from "vitest";
import { canDeleteWish } from "./wish-access";

const base = {
  viewerId: "u-kabir",
  authorId: "u-rohan",
  birthdayUserId: "u-riya",
  role: "member" as const,
  status: "approved" as const,
};

describe("canDeleteWish", () => {
  it("lets the author delete their own note", () => {
    expect(canDeleteWish({ ...base, authorId: "u-kabir" })).toBe(true);
  });

  it("lets a moderator delete anyone's note", () => {
    expect(canDeleteWish({ ...base, role: "moderator" })).toBe(true);
    expect(canDeleteWish({ ...base, role: "co_moderator" })).toBe(true);
  });

  it("stops ordinary members and unapproved members", () => {
    expect(canDeleteWish(base)).toBe(false);
    expect(canDeleteWish({ ...base, role: "moderator", status: "pending" })).toBe(false);
  });

  it("never lets the birthday person moderate their own wall", () => {
    expect(canDeleteWish({ ...base, viewerId: "u-riya", role: "moderator" })).toBe(false);
  });

  it("still lets the author delete on their own birthday", () => {
    expect(canDeleteWish({ ...base, viewerId: "u-riya", authorId: "u-riya" })).toBe(true);
  });
});
