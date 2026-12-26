/// <reference types="node" />
/**
 * Runs a module inside a Worker of the installed Google Chrome, as the app's engine does.
 * `null` where there is no Chrome: those tests are skipped then.
 */
import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

export interface Chrome {
  /** Calls the default export of `entry` (relative to this folder) in the worker. */
  run<T>(entry: string, input?: unknown): Promise<T>;
  close(): Promise<void>;
}

const PATHS = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"];
export const hasChrome = PATHS.some((p) => existsSync(p));

export async function startChrome(): Promise<Chrome> {
  const scripts = new Map<string, string>();
  const wasm = createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm");
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0] as string);
    if (path === "/zxing.wasm") {
      res.setHeader("content-type", "application/wasm");
      res.end(readFileSync(wasm));
    } else if (scripts.has(path)) {
      res.setHeader("content-type", "text/javascript; charset=utf-8");
      res.end(scripts.get(path));
    } else {
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end("<!doctype html>");
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  return {
    async run<T>(entry: string, input?: unknown): Promise<T> {
      const file = fileURLToPath(new URL(entry, import.meta.url));
      const url = `/${entry.replace(/^\.\//, "")}.js`;
      if (!scripts.has(url)) {
        const out = await build({
          stdin: { contents: `import f from ${JSON.stringify(file)}; self.onmessage = async (e) => { try { self.postMessage({ ok: await f(e.data) }); } catch (err) { self.postMessage({ error: err.stack || String(err) }); } };`, resolveDir: fileURLToPath(new URL(".", import.meta.url)), loader: "js" },
          bundle: true,
          write: false,
          format: "iife",
          platform: "browser",
          target: ["chrome91", "safari16.4"],
          charset: "utf8",
          logLevel: "error",
        });
        scripts.set(url, out.outputFiles[0]!.text);
      }
      const r = await page.evaluate(
        ([u, data]) =>
          new Promise<{ ok?: unknown; error?: string }>((done) => {
            const w = new Worker(u as string);
            const end = (v: { ok?: unknown; error?: string }) => {
              w.terminate();
              done(v);
            };
            w.onerror = (e) => end({ error: e.message });
            w.onmessage = (e) => end(e.data);
            w.postMessage(data);
          }),
        [url, input] as const,
      );
      if (r.error) throw new Error(r.error);
      return r.ok as T;
    },
    async close() {
      await browser.close();
      server.close();
    },
  };
}
