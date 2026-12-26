import { describe, expect, it } from "vitest";
import { buildHandoff, createAiClient, fakeProvider, readAnswer, type AiImage, type CompletionRequest } from "../src/index.ts";

const picture = (page: number): AiImage => ({ mime: "image/jpeg", base64: "AAAA", width: 900, height: 200, page });

describe("formulas", () => {
  it("come back as bare LaTeX with the picture they stand in", async () => {
    const asked: CompletionRequest[] = [];
    const provider = fakeProvider({
      reply: (req) => {
        asked.push(req);
        // Single backslashes and dollar signs: what small models write.
        return asked.length === 1
          ? '{"formulas":[{"picture":2,"latex":"$$x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a} \\tag{1}$$"},{"picture":3,"latex":"$E \\to mc^2$"},{"picture":9,"latex":" "}]}'
          : '{"formulas":[{"picture":1,"latex":"\\\\[a^2+b^2=c^2\\\\]"}]}';
      },
    });
    const ai = createAiClient({ connection: { preset: "openai", apiKey: "sk-test" }, provider, locale: "zh-Hant" });
    const images = Array.from({ length: 7 }, (_, i) => picture(i + 1));
    const r = await ai.readFormula({ images });
    expect(asked.map((q) => q.messages.at(-1)!.images?.length ?? 0).sort()).toEqual([1, 6]);
    expect(r.formulas).toEqual([
      { latex: "x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}", image: 1 },
      { latex: "E \\to mc^2", image: 2 },
      { latex: "a^2+b^2=c^2", image: 6 },
    ]);
    await expect(ai.readFormula({ images: [] })).rejects.toMatchObject({ fault: "no_picture" });
  });
  it("are found in the answer of another AI app", () => {
    const one = { images: [picture(1)] };
    const read = (answer: string, input = one) => readAnswer("readFormula", input, answer)?.formulas ?? null;
    expect(read("Here are the formulas:\n\n$$\nE = mc^2\n$$\n\nand\n\n\\[ \\int_0^1 x\\,dx \\]")).toEqual([{ latex: "E = mc^2", image: 0 }, { latex: "\\int_0^1 x\\,dx", image: 0 }]);
    expect(read("```latex\n\\frac{a}{b}\n```")).toEqual([{ latex: "\\frac{a}{b}", image: 0 }]);
    expect(read("圖片裡的式子是 $v = s/t$，其中 $s$ 是距離。")).toEqual([{ latex: "v = s/t", image: 0 }, { latex: "s", image: 0 }]);
    expect(read("F = G\\frac{m_1 m_2}{r^2}")).toEqual([{ latex: "F = G\\frac{m_1 m_2}{r^2}", image: 0 }]);
    expect(read("$$a$$\n$$b$$", { images: [picture(1), picture(2)] })).toEqual([{ latex: "a", image: 0 }, { latex: "b", image: 1 }]);
    for (const other of ["https://example.com/a_b?c=1", "It costs $5 or $6.", "明天下午三點開會，請帶報告。"]) expect(read(other)).toBeNull();
    for (const locale of ["en", "zh-Hant", "zh-Hans"] as const) expect(read(buildHandoff("readFormula", one, { locale }).prompt)).toBeNull();
  });
});
