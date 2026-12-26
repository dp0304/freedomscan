import { describe, expect, it } from "vitest";
import {
  buildPath,
  confidenceLevel,
  DOCUMENT_FIELDS,
  DOCUMENT_SCHEMA_VERSION,
  DocumentType,
  EditAction,
  MCP_TOOL_INPUTS,
  MCP_TOOL_NAMES,
  parseDocumentMeta,
  PLAN_LIMITS,
  safeParseDocumentMeta,
  SaveDocumentInput,
  splitRouteKey,
  TYPE_DEFAULT_FOLDER,
} from "../src/index.ts";

// Appendix C example, verbatim.
const appendixC = {
  schema: "freedomscan.document/1.0",
  id: "01JFZ6Q8K3V5W7X9Y2Z4A6B8C0",
  region: "intl-us",
  title: "收據 Costco 83.20",
  type: "receipt",
  language: "zh-Hant",
  documentDate: "2026-03-14",
  capturedAt: "2026-03-14T18:22:05-07:00",
  source: { kind: "camera", mode: "receipt", device: "iPhone" },
  folder: "財務/收據/2026",
  tags: ["日用品"],
  sensitivity: "normal",
  pages: 1,
  fields: [
    { key: "vendor", value: "Costco", confidence: 0.98, page: 1, box: [0.12, 0.05, 0.62, 0.11] },
    { key: "total", value: 83.2, currency: "USD", confidence: 0.96, page: 1, box: [0.55, 0.81, 0.88, 0.86] },
    { key: "tax", value: 6.1, currency: "USD", confidence: 0.71, page: 1, box: [0.55, 0.76, 0.88, 0.8], needsReview: true },
  ],
  reminders: [],
  version: { number: 1, author: { kind: "user", device: "iPhone" }, createdAt: "2026-03-14T18:22:40-07:00" },
};

describe("document.json (App. C)", () => {
  it("parses the appendix example", () => {
    const meta = parseDocumentMeta(appendixC);
    expect(meta.fields).toHaveLength(3);
    expect(meta.type).toBe("receipt");
  });

  it("rejects an unknown schema version", () => {
    expect(safeParseDocumentMeta({ ...appendixC, schema: "freedomscan.document/2.0" }).success).toBe(false);
  });

  it("reads what a newer 1.x added, without the parts it does not know", () => {
    const due = { dueDate: "2027-01-01", leadTimes: [{ days: 1 }] };
    const meta = parseDocumentMeta({ ...appendixC, type: "boarding_pass", source: { kind: "camera", mode: "hologram", device: "Pixel" }, reminders: [{ kind: "gate_closes", ...due }, { kind: "return_by", ...due }] });
    expect(meta).toMatchObject({ type: "other", source: { kind: "camera", device: "Pixel" }, reminders: [{ kind: "return_by", enabled: true }] });
    expect(meta.source.mode).toBeUndefined();
    // The number of the version alone changes nothing.
    expect(parseDocumentMeta({ ...appendixC, schema: "freedomscan.document/1.12" }).schema).toBe(DOCUMENT_SCHEMA_VERSION);
    // Something broken is not something new.
    expect(safeParseDocumentMeta({ ...appendixC, type: 7 }).success).toBe(false);
    expect(safeParseDocumentMeta({ ...appendixC, reminders: [{ kind: "return_by" }] }).success).toBe(false);
    expect(safeParseDocumentMeta(null).success).toBe(false);
  });
});

describe("catalogs", () => {
  it("has fields and a default folder for every document type", () => {
    for (const t of DocumentType.options) {
      expect(DOCUMENT_FIELDS[t].length).toBeGreaterThan(0);
      expect(t in TYPE_DEFAULT_FOLDER).toBe(true);
    }
  });

  it("matches the plan table (§10.1)", () => {
    expect(PLAN_LIMITS.free.aiPagesPerMonth).toBe(50);
    expect(PLAN_LIMITS.free.mcpCallsPerDay).toBe(100);
    expect(PLAN_LIMITS.plus.aiPagesPerMonth).toBe(300);
    expect(PLAN_LIMITS.family.members).toBe(6);
  });

  it("maps confidence to levels", () => {
    expect(confidenceLevel(0.98)).toBe("high");
    expect(confidenceLevel(0.71)).toBe("medium");
    expect(confidenceLevel(0.2)).toBe("low");
  });
});

describe("MCP contract (App. F)", () => {
  it("has an input schema per tool and no delete tool", () => {
    expect(Object.keys(MCP_TOOL_INPUTS).sort()).toEqual([...MCP_TOOL_NAMES].sort());
    expect(MCP_TOOL_NAMES.some((n) => n.includes("delete"))).toBe(false);
  });

  it("validates save_document needs a folder and content", () => {
    expect(SaveDocumentInput.safeParse({ title: "x" }).success).toBe(false);
    expect(SaveDocumentInput.safeParse({ title: "x", folderPath: "稅務/2026", content: "# hi" }).success).toBe(true);
  });

  it("parses edit actions", () => {
    expect(EditAction.parse({ kind: "redact", targets: ["taxpayerId"] }).kind).toBe("redact");
  });
});

describe("api helpers", () => {
  it("splits route keys and builds paths", () => {
    expect(splitRouteKey("GET /v1/documents/:id")).toEqual({ method: "GET", path: "/v1/documents/:id" });
    expect(buildPath("/v1/documents/:id/versions/:number/restore", { id: "a b", number: 3 })).toBe(
      "/v1/documents/a%20b/versions/3/restore",
    );
    expect(() => buildPath("/v1/documents/:id")).toThrow();
  });
});
