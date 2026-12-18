import { describe, expect, it } from "vitest";
import { sanitizeDbError } from "./db-error";

describe("sanitizeDbError", () => {
  it("strips Postgres constraint details and Failing row leaks", () => {
    const res = sanitizeDbError({
      code: "23514",
      message: 'new row for relation "wishes" violates check constraint "wishes_message_or_image_check". Failing row contains (id, secret).',
    });
    expect(res.code).toBe("invalid_input");
    expect(res.message).not.toContain("Failing row");
    expect(res.message).not.toContain("wishes_message_or_image_check");
  });

  it("maps unique constraint violations cleanly", () => {
    expect(sanitizeDbError({ code: "23505", message: 'duplicate key value violates unique constraint "profiles_username_key"' })).toEqual({
      code: "username_taken",
      message: "That username is already taken.",
    });
  });

  it("preserves clean app-authored RPC messages after <code>:", () => {
    expect(
      sanitizeDbError({ message: "room_limit: You can only create up to 6 rooms per account." }),
    ).toEqual({
      code: "room_limit",
      message: "You can only create up to 6 rooms per account.",
    });
  });
});
