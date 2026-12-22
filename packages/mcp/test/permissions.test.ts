import { describe, expect, it } from "vitest";
import type { Folder } from "@freedomscan/schema";
import { AccessResolver, folderLevel, grantExpired, visibleFolders } from "../src/index.ts";
import { FOLDERS, grant, NOW } from "./fixtures.ts";

const level = (g: ReturnType<typeof grant>, id: string) => folderLevel(g, FOLDERS.find((f) => f.id === id)!, FOLDERS, NOW);

describe("folderLevel", () => {
  it("nothing granted → every folder hidden", () => {
    for (const f of FOLDERS) expect(level(grant({}), f.id)).toBe("hidden");
  });

  it("explicit grants apply and children inherit them", () => {
    const g = grant({ f_home: "read" });
    expect(level(g, "f_home")).toBe("read");
    expect(level(g, "f_bills")).toBe("read");
    expect(level(g, "f_work")).toBe("hidden");
  });

  it("an explicit child grant overrides the parent in both directions", () => {
    expect(level(grant({ f_home: "write", f_bills: "titles" }), "f_bills")).toBe("titles");
    expect(level(grant({ f_home: "titles", f_bills: "write" }), "f_bills")).toBe("write");
    expect(level(grant({ f_home: "write", f_bills: "hidden" }), "f_bills")).toBe("hidden");
  });

  it("defaultLevel applies to folders without a grant, never to sensitive ones", () => {
    const g = grant({}, { defaultLevel: "read" });
    expect(level(g, "f_home")).toBe("read");
    expect(level(g, "f_bills")).toBe("read");
    expect(level(g, "f_finance")).toBe("read");
    expect(level(g, "f_tax")).toBe("hidden");
    expect(level(g, "f_tax26")).toBe("hidden"); // below a sensitive folder
    expect(level(g, "f_bank")).toBe("hidden"); // sensitive child of a normal folder
  });

  it("granting a parent does not open a sensitive child", () => {
    const g = grant({ f_finance: "write" });
    expect(level(g, "f_finance")).toBe("write");
    expect(level(g, "f_bank")).toBe("hidden");
  });

  it("an explicitly granted sensitive folder opens its subtree", () => {
    const g = grant({ f_tax: "read" });
    expect(level(g, "f_tax")).toBe("read");
    expect(level(g, "f_tax26")).toBe("read");
    expect(level(grant({ f_bank: "read" }), "f_bank")).toBe("read");
  });

  it("an expired grant hides everything", () => {
    const g = grant({ f_home: "write" }, { expiresAt: "2026-03-15T11:59:59Z" });
    expect(grantExpired(g, NOW)).toBe(true);
    expect(level(g, "f_home")).toBe("hidden");
    expect(visibleFolders(g, FOLDERS, NOW)).toEqual([]);
    // Not yet expired one second earlier.
    expect(folderLevel(g, FOLDERS[0]!, FOLDERS, new Date("2026-03-15T11:59:58Z"))).toBe("write");
  });

  it("an unparseable expiry counts as expired (fail closed)", () => {
    expect(grantExpired(grant({}, { expiresAt: "not a date" }), NOW)).toBe(true);
  });

  it("a folder listed twice gets the lower level", () => {
    const g = grant({});
    g.folders = [
      { folderId: "f_home", level: "write" },
      { folderId: "f_home", level: "titles" },
    ];
    expect(level(g, "f_home")).toBe("titles");
  });

  it("survives a parent cycle in corrupt data", () => {
    const a: Folder = { id: "a", libraryId: "l", parentId: "b", name: "a", path: "a", sensitive: false };
    const b: Folder = { id: "b", libraryId: "l", parentId: "a", name: "b", path: "b", sensitive: false };
    expect(folderLevel(grant({ a: "read" }), b, [a, b], NOW)).toBe("read");
  });
});

describe("visibleFolders", () => {
  it("lists only folders at titles or above, sorted by path", () => {
    const v = visibleFolders(grant({ f_work: "titles", f_home: "read", f_bills: "hidden" }), FOLDERS, NOW);
    expect(v.map((x) => [x.folder.path, x.level])).toEqual([
      ["Home", "read"],
      ["Work", "titles"],
    ]);
  });
});

describe("AccessResolver.documentAccess", () => {
  it("hides sensitive documents outside a sensitive grant and masks fields there", () => {
    const r = new AccessResolver(grant({ f_home: "read", f_tax: "read" }), FOLDERS, NOW);
    expect(r.documentAccess({ folderId: "f_home", sensitivity: "sensitive" }).level).toBe("hidden");
    const normal = r.documentAccess({ folderId: "f_home", sensitivity: "normal" });
    expect(normal).toMatchObject({ level: "read", maskSensitiveFields: true });
    const inTax = r.documentAccess({ folderId: "f_tax26", sensitivity: "sensitive" });
    expect(inTax).toMatchObject({ level: "read", sensitiveGrant: true, maskSensitiveFields: false });
  });

  it("unknown folders are hidden", () => {
    const r = new AccessResolver(grant({}, { defaultLevel: "write" }), FOLDERS, NOW);
    expect(r.documentAccess({ folderId: "nope", sensitivity: "normal" }).level).toBe("hidden");
  });
});
