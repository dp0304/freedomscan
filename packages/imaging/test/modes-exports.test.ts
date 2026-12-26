import { describe, expect, it } from "vitest";
import * as imaging from "../src/index.ts";

describe("Modes v2 public API", () => {
  it("is exported from the package entry", () => {
    for (const name of [
      "estimatePageCurl",
      "dewarpPage",
      "flattenBookSpread",
      "removeGutterShadow",
      "cleanExamPaper",
      "cleanExamPaperWith",
      "layoutCopies",
      "classifyCardSide",
      "orderCardSides",
      "findMrz",
      "passportDataPageQuad",
      "cleanCarbonForm",
      // unchanged entry points the app uses
      "removeHandwriting",
      "layoutIdCard",
    ] as const) {
      expect(typeof (imaging as Record<string, unknown>)[name], name).toBe("function");
    }
    expect(imaging.DOCUMENT_SIZES_MM.passport.widthMm).toBe(125);
  });
});
