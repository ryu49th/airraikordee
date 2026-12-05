import { describe, expect, it } from "vitest";
import type { House, Member, Role } from "./backend";
import { detachChoice } from "./detachDevice";

const member = (personId: string, role: Role): Member => ({ personId, role, joinedTs: 0, online: true });
const home = (members: Member[]) => ({ device: { room: "ห้องนอน" }, members }) as Pick<House, "members" | "device">;
const owner = member("a", "owner");
const other = member("b", "member");
const shared = home([owner, other]);

describe("detaching a device", () => {
  it("lets the sole owner and a regular member leave", () => {
    expect(detachChoice(home([owner]), "a", "leave", "", "")).toEqual({ action: "leave" });
    expect(detachChoice(shared, "b", "leave", "", "")).toEqual({ action: "leave" });
    expect(detachChoice(shared, "outsider", "leave", "", "")).toBeNull();
  });

  it("requires a current member as the new owner", () => {
    expect(detachChoice(shared, "a", "leave", "", "")).toBeNull();
    expect(detachChoice(shared, "a", "transfer", "", "")).toBeNull();
    expect(detachChoice(shared, "a", "transfer", "a", "")).toBeNull();
    expect(detachChoice(shared, "a", "transfer", "b", "")).toEqual({ action: "transfer", newOwnerUid: "b" });
  });

  it("requires the owner to confirm the current room name", () => {
    expect(detachChoice(shared, "a", "deleteForAll", "", "ห้อง")).toBeNull();
    expect(detachChoice(shared, "a", "deleteForAll", "", " ห้องนอน ")).toEqual({ action: "deleteForAll" });
    expect(detachChoice(shared, "b", "deleteForAll", "", "ห้องนอน")).toBeNull();
  });
});
