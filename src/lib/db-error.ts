// Maps Postgres / PostgREST errors to safe client-facing error codes & messages,
// stripping constraint names, column names, and "Failing row contains (...)" leaks.
import type { DataErrorCode } from "./types";

const KNOWN_CODES: DataErrorCode[] = [
  "not_signed_in",
  "profile_missing",
  "profile_update_limit",
  "room_limit",
  "poll_limit",
  "rate_limited",
  "cooldown",
  "unavailable",
  "room_not_found",
  "not_allowed",
  "not_found",
  "username_taken",
  "invalid_input",
];

const GENERIC_BY_CODE: Record<DataErrorCode, string> = {
  not_signed_in: "Please sign in to continue.",
  profile_missing: "Please finish setting up your profile.",
  profile_update_limit: "You can only update your profile twice a month.",
  room_limit: "You've reached the maximum number of rooms.",
  poll_limit: "You've reached the maximum number of polls for this birthday.",
  rate_limited: "Too many attempts. Wait a few minutes and try again.",
  cooldown: "Please wait before asking to join again.",
  unavailable: "Joining isn't available right now.",
  room_not_found: "That room couldn't be found.",
  not_allowed: "You don't have permission to do that.",
  not_found: "That item couldn't be found.",
  username_taken: "That username is already taken.",
  invalid_input: "Please check your input and try again.",
  unknown: "Something went wrong. Please try again.",
};

const PG_INTERNALS_RE = /failing row contains|violates|constraint|relation\s+"|column\s+"|duplicate key|pgrst|syntax error|permission denied for|schema\s+"/i;

export function sanitizeDbError(error: { message?: string; code?: string } | null | undefined): {
  code: DataErrorCode;
  message: string;
} {
  const raw = (error?.message ?? "").trim();
  let code = KNOWN_CODES.find((k) => raw.includes(k));

  if (!code) {
    if (error?.code === "23505") {
      if (/username|profiles_username/i.test(raw)) {
        code = "username_taken";
      } else {
        return { code: "invalid_input", message: "That entry already exists." };
      }
    } else if (error?.code === "23514" || error?.code === "22P02" || error?.code === "22001" || error?.code === "23502" || error?.code === "23503") {
      code = "invalid_input";
    } else if (error?.code === "42501") {
      code = "not_allowed";
    } else {
      code = "unknown";
    }
  }

  // Only forward explicit app-authored RPC messages formatted as "<code>: <human message>".
  const prefix = `${code}:`;
  if (raw.startsWith(prefix) && !PG_INTERNALS_RE.test(raw)) {
    const clean = raw.slice(prefix.length).trim();
    if (clean && clean.length <= 240) {
      return { code, message: clean };
    }
  }

  return { code, message: GENERIC_BY_CODE[code] };
}
