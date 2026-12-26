/**
 * Renders the bench's HTML documents with the installed Google Chrome (playwright-core, nothing is
 * downloaded): pictures at a given resolution, the same page as a PDF, and the true text, tables and
 * boxes straight from the DOM.
 */
import { chromium, type Browser, type Page } from "playwright-core";
import { decode as decodePng } from "fast-png";
import type { RgbaImage } from "@freedomscan/imaging";
import { readLines, readTruth, type PageTruth, type TruthLine } from "./truth.ts";

/** CSS px per mm. */
export const PX_MM = 96 / 25.4;

export interface Rendered {
  image: RgbaImage;
  truth: PageTruth;
}

export class Chrome {
  private readonly browser: Browser;

  private constructor(browser: Browser) {
    this.browser = browser;
  }

  static async launch(): Promise<Chrome> {
    return new Chrome(await chromium.launch({ channel: "chrome", headless: true, args: ["--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb"] }));
  }

  /** A fresh page each time: after a resize Chrome sometimes captures with the old size. */
  private async open(html: string, widthMm: number, heightMm: number, dpi: number): Promise<Page> {
    const viewport = { width: Math.round(widthMm * PX_MM), height: Math.round(heightMm * PX_MM) };
    const page = await (await this.browser.newContext({ deviceScaleFactor: dpi / 96, viewport })).newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    return page;
  }

  /** Page picture at `dpi` and its truth in the same pixels. */
  async render(html: string, widthMm: number, heightMm: number, dpi: number): Promise<Rendered> {
    const page = await this.open(html, widthMm, heightMm, dpi);
    const truth = (await page.evaluate(readTruth, dpi / 96)) as PageTruth;
    const png = decodePng(await page.screenshot({ type: "png", timeout: 120_000 }));
    await page.context().close();
    const n = png.width * png.height;
    const data = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) data[i * 4 + c] = png.data[i * png.channels + c]!;
      data[i * 4 + 3] = 255;
    }
    return { image: { width: png.width, height: png.height, data }, truth };
  }

  /** The printed lines of the page, in the pixels of a picture at `dpi`. */
  async lines(html: string, widthMm: number, heightMm: number, dpi: number): Promise<TruthLine[]> {
    const page = await this.open(html, widthMm, heightMm, dpi);
    const lines = (await page.evaluate(readLines, dpi / 96)) as TruthLine[];
    await page.context().close();
    return lines;
  }

  async pdf(html: string, widthMm: number, heightMm: number): Promise<Uint8Array> {
    const page = await this.open(html, widthMm, heightMm, 96);
    const pdf = await page.pdf({ width: `${widthMm}mm`, height: `${heightMm}mm`, printBackground: true, margin: { top: "0", right: "0", bottom: "0", left: "0" }, pageRanges: "1" });
    await page.context().close();
    return new Uint8Array(pdf);
  }

  async close(): Promise<void> {
    await this.browser.close();
  }
}
