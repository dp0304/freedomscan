import { describe, expect, it } from "vitest";
import { docTypeLabel } from "@freedomscan/i18n";
import { LOCALES, type EditAction, type Locale } from "@freedomscan/schema";
import { callTool, listed, say, type Said } from "../src/index.ts";
import { WORDS } from "../src/words/index.ts";
import { ctx, grant, setup } from "./fixtures.ts";

/** Somebody decides about the request of an AI by what they read there, so it is in their language. */
const keys = Object.keys(WORDS.en) as Said[];
const wrong = (locale: Locale, bad: (text: string, key: Said) => boolean) => keys.filter((k) => bad(WORDS[locale][k], k));
const places = (text: string) => [...new Set(text.match(/\{\w+\}/g))].sort().join();

describe("the words of a request", () => {
  it.each(LOCALES)("%s has all of them, with the same places to fill in", (locale) => {
    expect(Object.keys(WORDS[locale])).toEqual(keys);
    expect(wrong(locale, (text) => !text.trim())).toEqual([]);
    // "1 day" and "{n} days" are two texts; which one it is decides `n`.
    expect(wrong(locale, (text, k) => places(text) !== places(WORDS.en[k]))).toEqual([]);
  });

  it.each(LOCALES.filter((l) => l !== "en"))("%s is no English in disguise", (locale) => {
    const same = ["Documents", "Download", "Pages", "Password", "Tags", "Type"]; // (words that are the same there)
    expect(wrong(locale, (text, k) => /\p{L}{3}/u.test(text.replace(/\{\w+\}/g, "")) && text === WORDS.en[k] && !same.includes(text))).toEqual([]);
  });

  it("keeps to the marks and spaces of each language", () => {
    for (const locale of LOCALES) expect(wrong(locale, (text) => /!|！|\.\.\.|["']/.test(text)), locale).toEqual([]);
    expect(wrong("fr", (text) => /[^\u202F][?;]|[^\u00A0]:|«[^\u00A0]|[^\u00A0]»/.test(text))).toEqual([]);
    expect(wrong("zh-Hant", (text) => /[“”]/.test(text))).toEqual([]);
    expect(wrong("zh-Hans", (text) => /[「」]/.test(text))).toEqual([]);
    expect(wrong("de", (text) => /”|\b(Sie|Ihre?)\b/.test(text))).toEqual([]);
    expect(wrong("ja", (text) => / /.test(text))).toEqual([]);
    // A particle changes with the sound before it, which nobody knows of a name.
    expect(wrong("ko", (text) => /\{(who|title|folder|name|key|what)\}’?(은|는|이|가|을|를|과|와|으로|로)(?![가-힣])/.test(text))).toEqual([]);
  });

  it("fills in what is given, and nothing twice", () => {
    expect(say("en", "wantsMove", { who: "Claude", title: "{folder}", folder: "Home" })).toBe("Claude wants to move “{folder}” to Home");
    expect(say(undefined, "tags")).toBe("Tags");
    expect(say("xx" as Locale, "tags")).toBe("Tags");
    expect(LOCALES.filter((l) => listed(l, ["a", "b"]) === "a、b")).toEqual(["zh-Hans", "zh-Hant", "ja"]);
  });
});

describe("a request, for whoever decides", () => {
  const ask = async (locale: Locale, tool: "propose_edit" | "save_document" | "fill_form" | "create_share_link", input: object) => {
    const { opts, notifier } = setup();
    const r = await callTool({ ...ctx(grant({ f_home: "propose" }, { profileCards: true, shareLinks: true })), locale }, opts, tool, input);
    expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
    // The AI itself is answered in English.
    expect(JSON.stringify(r.structuredContent)).toMatch(/Waiting for|needs the user|becomes active only/);
    return notifier.sent[0]!;
  };
  const edit = (locale: Locale, action: EditAction, reason?: string) => ask(locale, "propose_edit", { documentId: "d_receipt", action, ...(reason ? { reason } : {}) });

  it.each(LOCALES)("%s: the sentence and every row", async (locale) => {
    const w = WORDS[locale];
    const moved = await edit(locale, { kind: "rename", title: "Latte" }, "Shorter");
    expect(moved.summary).toBe(say(locale, "wantsRename", { who: "Claude", title: "Coffee receipt" }));
    expect(moved.diff.map((d) => d.label)).toEqual([w.title, w.reason]);

    const black = await edit(locale, { kind: "redact", targets: ["Latte"], regions: [{ page: 1, box: [0, 0, 0.5, 0.5] }], saveAsNewDocument: true } as EditAction);
    expect(black.summary).toBe(say(locale, "wantsRedact", { who: "Claude", title: "Coffee receipt" }));
    expect(black.diff).toEqual([
      { label: w.redact, before: null, after: listed(locale, [say(locale, "words", { what: "Latte" }), say(locale, "area", { page: 1 })]) },
      { label: w.saveAs, before: null, after: w.newCopy },
    ]);

    const filled = await ask(locale, "fill_form", { documentId: "d_receipt", profileCardId: "pc_anna" });
    const card = say(locale, "cardOf", { name: "Anna" });
    expect(filled.summary).toBe(say(locale, "wantsFill", { who: "Claude", title: "Coffee receipt", card }));
    expect(filled.diff[0]).toEqual({ label: w.valuesFrom, before: null, after: card });

    const shared = await ask(locale, "create_share_link", { documentIds: ["d_receipt"], expiresInDays: 1, allowDownload: false });
    expect(shared.summary).toBe(say(locale, "wantsShareOne", { who: "Claude" }));
    expect(shared.diff.map((d) => [d.label, d.after])).toEqual([
      [w.documents, `Coffee receipt · ${docTypeLabel("receipt", locale)} · Home`],
      [w.expires, w.inOneDay],
      [w.password, w.none],
      [w.download, w.viewOnly],
    ]);
    for (const p of [moved, black, filled, shared]) {
      expect(JSON.stringify([p.summary, p.diff])).not.toMatch(/\{\w+\}/);
      if (locale !== "en") expect(JSON.stringify([p.summary, p.diff])).not.toMatch(/wants to|profile card|redacted|view only/);
    }
  });
});
