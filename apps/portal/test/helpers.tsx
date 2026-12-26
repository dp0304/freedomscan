import type { InboxItem, PublicInboxView } from "@freedomscan/schema";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { createDemoApi } from "../src/api/demo.ts";
import type { PortalApi, UploadFile } from "../src/api/types.ts";
import type { CapturedPage } from "../src/capture/types.ts";
import { AppContext, type AppServices } from "../src/context.ts";
import { readEnv, type PortalEnv } from "../src/env.ts";
import { formatMessage, type Params } from "../src/i18n/format.ts";
import { createPortalI18n } from "../src/i18n/load.ts";
import { en, type MessageKey } from "../src/i18n/messages/en.ts";

/** English UI text exactly as the app renders it. */
export function msg(key: MessageKey, params: Params = {}): string {
  return formatMessage(en[key], params, "en");
}

export function testEnv(over: Partial<PortalEnv> = {}): PortalEnv {
  return { ...readEnv({}, ""), ...over };
}

export function demoApi(edition: "intl" | "cn" = "intl"): PortalApi {
  return createDemoApi({ edition, locale: "en", latencyMs: 0 });
}

export function renderWithApp(ui: ReactElement, opts: { api?: PortalApi; env?: Partial<PortalEnv> } = {}) {
  const env = testEnv(opts.env);
  const services: AppServices = {
    env,
    api: opts.api ?? demoApi(env.edition),
    i18n: createPortalI18n("en", env.edition),
    setLocale: () => undefined,
  };
  return { services, ...render(<AppContext.Provider value={services}>{ui}</AppContext.Provider>) };
}

/** The start of a JPEG: enough for everything that only reads its size. */
export function tinyJpeg(width: number, height: number): Uint8Array {
  const [w, h] = [width, height].map((v) => [v >> 8, v & 255]) as [number[], number[]];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, ...h, ...w, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
}

let n = 0;
export function fakePage(over: Partial<CapturedPage> = {}): CapturedPage {
  n += 1;
  return {
    id: `page-${n}`,
    kind: "image",
    blob: new Blob([`jpeg-${n}`], { type: "image/jpeg" }),
    mimeType: "image/jpeg",
    pageCount: 1,
    width: 1200,
    height: 1600,
    url: `blob:test/page-${n}`,
    source: "upload",
    ...over,
  };
}

export function fakeUpload(name = "file", pages = 1): UploadFile {
  return { blob: new Blob([`%PDF-1.7 ${name}`], { type: "application/pdf" }), fileName: `${name}.pdf`, mimeType: "application/pdf", pages };
}

/** A demo API whose inbox has a short checklist, so UI tests stay quick. */
export function shortInboxApi(items: InboxItem[], over: Partial<PublicInboxView> = {}, edition: "intl" | "cn" = "intl"): PortalApi {
  const base = demoApi(edition);
  return {
    ...base,
    async getInbox(token) {
      const view = await base.getInbox(token);
      return { ...view, items, ...over };
    },
  };
}
