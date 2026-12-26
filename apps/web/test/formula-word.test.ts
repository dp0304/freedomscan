import { describe, expect, it } from "vitest";
import { parseXml, toOmml } from "@freedomscan/ocr/formula";
import { formulasDocx } from "../src/features/tools/formulaOut.ts";
import { mathMl } from "../src/lib/math.ts";

/** Word's own markup with the texts in it, without the looks: "f[num[a]den[b]]". */
const plain = (tex: string): string => {
  const say = (n: ReturnType<typeof parseXml>): string => (n.tag === "m:t" ? n.text : /Pr$/.test(n.tag) ? n.kids.map((k) => (k.tag === "m:chr" || k.tag === "m:begChr" || k.tag === "m:endChr" ? k.at["m:val"] : "")).join("") : n.tag === "m:r" || n.tag === "" ? n.kids.map(say).join("") : `${n.tag.slice(2)}[${n.kids.map(say).join("")}]`);
  return say(parseXml(toOmml(mathMl(tex)!))).replaceAll("\u200b", "");
};

describe("formulas for Word", () => {
  it("keep their structure", () => {
    expect(plain("\\frac{a}{b}")).toBe("f[num[a]den[b]]");
    expect(plain("x_i^2+\\sqrt[3]{x}")).toBe("sSubSup[e[x]sub[i]sup[2]]+rad[deg[3]e[x]]");
    // A sum takes along what is added up, and stops at the next sign.
    expect(plain("\\sum_{i=1}^n a_i b = \\int f(x)dx + C")).toBe("nary[∑sub[i=1]sup[n]e[sSub[e[a]sub[i]]b]]=nary[∫sub[]sup[]e[f(x)dx]]+C");
    expect(plain("\\left(\\frac{a}{b}\\right]")).toBe("d[(]e[f[num[a]den[b]]]]");
    expect(plain("\\begin{cases}x\\\\y\\end{cases}")).toBe("d[{e[m[mr[e[x]]mr[e[y]]]]]");
    expect(plain("\\sin 2x + \\lim_{x\\to0}y")).toBe("func[fName[sin]e[2x]]+func[fName[limLow[e[lim]lim[x→0]]]e[y]]");
    expect(plain("\\vec{v}\\overline{AB}")).toBe("acc[\u20d7e[v]]bar[e[AB]]");
    // Nothing that Word would show as an empty frame.
    expect(toOmml(mathMl("\\begin{aligned}x&=1\\\\&=2\\end{aligned}")!)).not.toContain("<m:e/>");
    expect(toOmml(mathMl("a<b\\;\\text{if }c")!)).toContain("&lt;");
  });

  it("make a Word file, without the ones that aren't finished", () => {
    const text = new TextDecoder().decode(formulasDocx(["E=mc^2", "\\frac{a}{", "a"], "a4"));
    expect(text.startsWith("PK")).toBe(true);
    expect(text.match(/<m:oMath>/g)).toHaveLength(2);
    expect(text).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
  });
});
