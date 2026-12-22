import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../src/App.tsx";
import { boot } from "../src/boot.ts";
import { readEnv } from "../src/env.ts";
import { formatMessage } from "../src/i18n/format.ts";
import { zhHant } from "../src/i18n/messages/zh-Hant.ts";
import { matchRoute } from "../src/routes.ts";
import { msg } from "./helpers.tsx";

async function start(path: string, search: string, languages: string[], apiBaseUrl?: string) {
  window.history.replaceState(null, "", path + search);
  const env = readEnv(apiBaseUrl ? { VITE_API_BASE_URL: apiBaseUrl } : {}, search);
  const booted = boot(env, matchRoute(path), search, languages);
  // App suspends on the boot promise (React `use`), so let it settle inside act.
  await act(async () => {
    render(<App boot={booted} />);
    await booted.catch(() => undefined);
  });
}

describe("app boot", () => {
  it("loads the inbox route in the demo, in English", async () => {
    await start("/r/demo", "?demo=1", ["en-US"]);
    expect(await screen.findByRole("heading", { name: msg("inbox.title", { owner: "Anna Lee" }) }, { timeout: 5000 })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
  });

  it("follows the phone's language (zh-TW → Traditional Chinese)", async () => {
    await start("/r/demo", "?demo=1", ["zh-TW", "en"]);
    const title = formatMessage(zhHant["inbox.title"], { owner: "李安娜" }, "zh-Hant");
    expect(await screen.findByRole("heading", { name: title }, { timeout: 5000 })).toBeTruthy();
    expect(document.documentElement.lang).toBe("zh-Hant");
  });

  it("shows a not-found page for unknown paths", async () => {
    await start("/nope", "", ["en"], "https://api.example.com");
    expect(await screen.findByRole("heading", { name: msg("closed.notFound.title") }, { timeout: 5000 })).toBeTruthy();
  });
});
