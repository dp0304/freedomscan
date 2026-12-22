import { describe, expect, it } from "vitest";
import type { Field, PacketRequirement, PacketTemplate } from "@freedomscan/schema";
import { isPacketComplete, matchPacket, type PacketCandidate } from "../src/index.ts";
import { NOW } from "./fixtures.ts";

const req = (r: Omit<PacketRequirement, "minCount"> & { minCount?: number }): PacketRequirement => ({ ...r, minCount: r.minCount ?? 1 });
const f = (key: string, value: Field["value"]): Field => ({ key, value, confidence: 0.95 });

// Mirrors App. D / @freedomscan/regions (anyOfGroup "group" or "group/option").
const I9: PacketTemplate = {
  id: "us-i9-employment", edition: "intl", country: "US", title: "New job (Form I-9)",
  requirements: [
    req({ id: "i9_list_a", label: "List A document (identity and work authorization)", docTypes: ["passport", "id_card"], required: true, anyOfGroup: "i9/a" }),
    req({ id: "i9_list_b", label: "List B document (identity)", docTypes: ["drivers_license", "id_card"], required: true, anyOfGroup: "i9/bc" }),
    req({ id: "i9_list_c", label: "List C document (employment authorization)", docTypes: ["id_card", "certificate", "other"], required: true, anyOfGroup: "i9/bc", notes: "Unrestricted Social Security card; certified US birth certificate" }),
  ],
} as PacketTemplate;

const RENTAL: PacketTemplate = {
  id: "us-rental-application", edition: "intl", country: "US", title: "US rental application",
  requirements: [
    req({ id: "photo_id_front_back", label: "Photo ID (front and back)", docTypes: ["drivers_license", "id_card", "passport"], required: true }),
    req({ id: "recent_pay_stubs", label: "Recent pay stubs", docTypes: ["pay_stub"], minCount: 2, maxAgeDays: 90, ageField: "payDate", required: true, anyOfGroup: "income" }),
    req({ id: "employment_letter", label: "Employment verification letter", docTypes: ["other", "contract"], required: true, anyOfGroup: "income" }),
    req({ id: "bank_statements_2_months", label: "Bank statements (last 2 months)", docTypes: ["bank_statement"], minCount: 2, maxAgeDays: 90, required: true }),
    req({ id: "landlord_reference", label: "Previous landlord reference", docTypes: ["other"], required: false }),
  ],
} as PacketTemplate;

const doc = (id: string, type: PacketCandidate["type"], title: string, fields: Field[] = [], documentDate: string | null = null): PacketCandidate => ({ id, type, title, fields, documentDate });
const byId = (items: ReturnType<typeof matchPacket>) => Object.fromEntries(items.map((i) => [i.requirementId, i]));

describe("matchPacket: Form I-9 (List A OR List B + List C)", () => {
  it("a valid passport satisfies List A; B and C are not needed", () => {
    const items = byId(matchPacket(I9, [doc("pp", "passport", "Passport Wang Ming exp2031", [f("expiryDate", "2031-05-01")])], { now: NOW }));
    expect(items.i9_list_a).toMatchObject({ status: "found", documentIds: ["pp"] });
    expect(items.i9_list_b).toMatchObject({ status: "found", documentIds: [] });
    expect(items.i9_list_b!.detail).toMatch(/not needed/);
    expect(isPacketComplete(I9, Object.values(items))).toBe(true);
  });

  it("an expired passport does not count; driver's license + Social Security card do", () => {
    const docs = [
      doc("pp", "passport", "Passport", [f("expiryDate", "2020-01-01")]),
      doc("dl", "drivers_license", "Driver's License CA", [f("expiryDate", "2029-01-01")]),
      doc("ssc", "other", "Social Security Card"),
      doc("menu", "other", "Takeout menu"),
    ];
    const items = byId(matchPacket(I9, docs, { now: NOW }));
    expect(items.i9_list_b).toMatchObject({ status: "found", documentIds: ["dl"] });
    expect(items.i9_list_c).toMatchObject({ status: "found", documentIds: ["ssc"] });
    expect(items.i9_list_a!.status).toBe("found");
    expect(isPacketComplete(I9, Object.values(items))).toBe(true);
  });

  it("nothing usable: expired / missing with the alternatives explained", () => {
    const items = byId(matchPacket(I9, [doc("pp", "passport", "Passport", [f("expiryDate", "2020-01-01")])], { now: NOW }));
    expect(items.i9_list_a).toMatchObject({ status: "expired", documentIds: ["pp"] });
    expect(items.i9_list_b!.status).toBe("missing");
    expect(items.i9_list_a!.detail).toMatch(/or: List B/);
    expect(isPacketComplete(I9, Object.values(items))).toBe(false);
  });
});

describe("matchPacket: US rental application", () => {
  it("counts recent pay stubs, flags partial bank statements, ignores stale documents", () => {
    const docs = [
      doc("dl", "drivers_license", "Driver's License", [f("expiryDate", "2030-01-01")]),
      doc("ps1", "pay_stub", "Pay Stub Acme", [f("payDate", "2026-12-15")]),
      doc("ps2", "pay_stub", "Pay Stub Acme", [f("payDate", "2026-11-30")]),
      doc("ps0", "pay_stub", "Pay Stub Acme", [f("payDate", "2026-06-30")]),
      doc("bs1", "bank_statement", "Statement Chase", [f("period", "2026-11-01/2026-11-30")]),
      doc("bs0", "bank_statement", "Statement Chase", [f("period", "2026-01-01/2026-01-31")], "2026-01-31"),
    ];
    const items = byId(matchPacket(RENTAL, docs, { now: NOW }));
    expect(items.photo_id_front_back).toMatchObject({ status: "found", documentIds: ["dl"] });
    expect(items.recent_pay_stubs).toMatchObject({ status: "found", documentIds: ["ps1", "ps2"] });
    expect(items.employment_letter).toMatchObject({ status: "found", documentIds: [] });
    expect(items.bank_statements_2_months!.status).toBe("partial");
    expect(items.bank_statements_2_months!.detail).toMatch(/1 of 2/);
    expect(items.landlord_reference!.status).toBe("missing");
    expect(isPacketComplete(RENTAL, Object.values(items))).toBe(false);
  });

  it("old pay stubs are expired, an employment letter is the alternative", () => {
    const docs = [doc("ps0", "pay_stub", "Pay Stub", [f("payDate", "2026-03-31")]), doc("ps9", "pay_stub", "Pay Stub", [f("payDate", "2026-04-15")])];
    const stale = byId(matchPacket(RENTAL, docs, { now: NOW }));
    expect(stale.recent_pay_stubs!.status).toBe("expired");
    const withLetter = byId(matchPacket(RENTAL, [...docs, doc("letter", "other", "Employment Verification Letter Acme")], { now: NOW }));
    expect(withLetter.employment_letter).toMatchObject({ status: "found", documentIds: ["letter"] });
    expect(withLetter.recent_pay_stubs).toMatchObject({ status: "found", documentIds: [] });
  });
});
