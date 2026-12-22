import { describe, expect, it } from "vitest";
import { bestQuote, detectNotFound, parseCitations, parseCitationsDetailed } from "../src/index.ts";
import { doc } from "./helpers.ts";

const docs = [
  doc("ins", ["Car insurance policy\nPolicy holder: Anna", "Renewal date: 2027-01-15. Premium 420 EUR."], { title: "Car insurance" }),
  doc("bill", ["Electricity bill December\nAmount due: 88.10 EUR"], { title: "Electricity bill" }),
];

describe("parseCitations", () => {
  it("numbers valid citations in order of first use and reuses numbers", () => {
    const { text, citations } = parseCitations(
      "Renews on 2027-01-15 [[doc:ins p.2]]. The bill is 88.10 EUR [[doc:bill p.1]]. Premium 420 EUR [[doc:ins p.2]].",
      docs,
    );
    expect(text).toBe("Renews on 2027-01-15 [1]. The bill is 88.10 EUR [2]. Premium 420 EUR [1].");
    expect(citations.map((c) => [c.documentId, c.title, c.page])).toEqual([
      ["ins", "Car insurance", 2],
      ["bill", "Electricity bill", 1],
    ]);
  });

  it("drops citations to documents or pages not in context", () => {
    const r = parseCitationsDetailed("A [[doc:unknown p.1]]. B [[doc:ins p.7]]. C [[doc:bill p.1]].", docs);
    expect(r.text).toBe("A. B. C [1].");
    expect(r.citations).toHaveLength(1);
    expect(r.dropped).toBe(2);
  });

  it("accepts common formatting variants and several references in one marker", () => {
    const { text, citations } = parseCitations("X [[doc: ins , p. 2]] Y [[doc:bill page 1; doc:ins p.1]] Z [[doc:ins]]", docs);
    expect(text).toBe("X [1] Y [2][3] Z [3]");
    expect(citations.map((c) => `${c.documentId}:${c.page}`)).toEqual(["ins:2", "bill:1", "ins:1"]);
  });

  it("leaves non-citation double brackets alone", () => {
    expect(parseCitations("See [[Wiki Link]] for details.", docs).text).toBe("See [[Wiki Link]] for details.");
  });

  it("adds a quote from the cited page for highlighting", () => {
    const { citations } = parseCitations("Your policy renews on 2027-01-15 [[doc:ins p.2]].", docs);
    expect(citations[0]!.quote).toBe("Renewal date: 2027-01-15.");
  });

  it("works with CJK text", () => {
    const zh = [doc("z", ["汽車保險單\n續保日期：2027年1月15日"], { title: "車險" })];
    const { text, citations } = parseCitations("你的車險在2027年1月15日續保[[doc:z p.1]]。", zh);
    expect(text).toBe("你的車險在2027年1月15日續保[1]。");
    expect(citations[0]!.quote).toBe("續保日期：2027年1月15日");
  });
});

describe("bestQuote", () => {
  it("returns undefined when nothing on the page matches", () => {
    expect(bestQuote("the weather is nice", "Invoice total 12.00")).toBeUndefined();
  });
});

describe("detectNotFound", () => {
  it("detects the exact marker on the first line and keeps the explanation", () => {
    expect(detectNotFound("NOT_FOUND\nNo cancellation fee is mentioned.")).toEqual({
      notFound: true,
      text: "No cancellation fee is mentioned.",
    });
    expect(detectNotFound("NOT_FOUND: no fee listed")).toEqual({ notFound: true, text: "no fee listed" });
    expect(detectNotFound("**NOT_FOUND**")).toEqual({ notFound: true, text: "" });
  });

  it("detects the marker on its own line later in the text", () => {
    expect(detectNotFound("I checked both documents.\nNOT_FOUND\n")).toEqual({ notFound: true, text: "I checked both documents." });
  });

  it("does not trigger on ordinary prose", () => {
    expect(detectNotFound("The receipt was not found in the scan, but the total is 12 EUR.").notFound).toBe(false);
    expect(detectNotFound("Status: NOT_FOUND_ERROR in logs").notFound).toBe(false);
  });
});
