import { describe, expect, it } from "vitest";
import { enMessages, loadAppMessages } from "../src/i18n/messages.ts";

const args = (s: string) => new Set([...s.replace(/(=\d+|zero|one|two|few|many|other)\s*\{/g, "<").matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]));

describe("app catalogs", () => {
  for (const locale of ["zh-Hant", "zh-Hans"] as const) {
    it(`${locale} has every English key with the same placeholders`, async () => {
      const messages = await loadAppMessages(locale);
      for (const [key, en] of Object.entries(enMessages)) {
        const value = messages[key];
        expect(value, key).toBeTruthy();
        for (const a of args(en)) expect(value, `${key} keeps {${a}}`).toContain(`{${a}`);
      }
    });
  }
});
