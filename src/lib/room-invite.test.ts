import { describe, expect, it } from "vitest";
import { buildRoomInviteUrl, buildRoomShareText } from "./room-invite";

describe("room invite helpers", () => {
  it("builds join URL with origin and encoded code", () => {
    expect(buildRoomInviteUrl("CSEB26", "https://bdap.app")).toBe("https://bdap.app/join?code=CSEB26");
    expect(buildRoomInviteUrl("A B&C", "https://bdap.app")).toBe("https://bdap.app/join?code=A%20B%26C");
  });

  it("builds relative URL when no origin is given outside browser", () => {
    expect(buildRoomInviteUrl("CSEB26")).toBe("/join?code=CSEB26");
  });

  it("formats share text consistently", () => {
    expect(buildRoomShareText("CSE B", "CSEB26", "https://bdap.app/join?code=CSEB26")).toBe(
      "Join CSE B on bdap with code CSEB26: https://bdap.app/join?code=CSEB26",
    );
  });
});
