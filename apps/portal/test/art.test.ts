import type { InboxItem } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { faceOf } from "../src/ui/Art.tsx";

const item = (name: string, over: Partial<InboxItem> = {}): InboxItem => ({ id: name, name, required: true, maxPages: null, ...over }) as InboxItem;

describe("the picture of a requested item", () => {
  it("follows the scan mode when the requester chose one", () => {
    expect(faceOf(item("Anything", { suggestedMode: "passport" })).scene).toBe("passport");
    expect(faceOf(item("Anything", { suggestedMode: "receipt" })).icon).toBe("receipt");
  });

  it("else follows the words of its name", () => {
    expect(faceOf(item("Pay stubs (last 3)")).icon).toBe("statement");
    expect(faceOf(item("最近 3 張薪資單")).icon).toBe("statement");
    expect(faceOf(item("有照片的證件（正反面）")).icon).toBe("id_card");
    expect(faceOf(item("Passport photo page")).scene).toBe("passport");
    expect(faceOf(item("租约")).icon).toBe("sign");
  });

  it("does not guess: other names get a plain sheet", () => {
    expect(faceOf(item("Letter from the school")).icon).toBe("title");
    expect(faceOf(item("Bride and groom")).icon).toBe("title");
  });
});
