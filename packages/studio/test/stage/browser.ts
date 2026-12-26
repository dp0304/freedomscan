/// <reference types="node" />
/** Opens the stage in an installed browser and plays fingers on it. */
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium, webkit, type Browser, type CDPSession, type Page } from "playwright-core";
import type { Boot, Lab } from "./page.ts";

export type Name = "chrome" | "webkit";
const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"];
/** Browsers of this machine; tests for others are skipped. */
export const browsers: Record<Name, boolean> = { chrome: CHROME.some((p) => existsSync(p)), webkit: existsSync(webkit.executablePath()) };

type At = readonly [number, number];
export type Finger = { id: number; x: number; y: number };

export interface Stand {
  page: Page;
  /** Call something of `Lab` in the page. */
  lab<T>(f: (lab: Lab) => T | Promise<T>): Promise<T>;
  /** Page units → CSS px. */
  at(x: number, y: number): Promise<At>;
  fingers(type: "start" | "move" | "end", now: Finger[], changed: Finger): Promise<void>;
  /** One finger along points in CSS px, `ms` between them. */
  drag(points: readonly At[], o?: { ms?: number; hold?: number }): Promise<void>;
  /** Two fingers, each from one place to another. */
  pinch(a: readonly [At, At], b: readonly [At, At], steps?: number): Promise<void>;
  tap(p: At): Promise<void>;
  wait(ms: number): Promise<void>;
  /** Until page and handles rest. */
  rest(): Promise<void>;
  close(): Promise<void>;
}

let script: Promise<string> | undefined;
const bundle = (): Promise<string> =>
  (script ??= build({
    entryPoints: [fileURLToPath(new URL("./page.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["chrome91", "safari16.4"],
    charset: "utf8",
    logLevel: "error",
  }).then((r) => (r.outputFiles[0] as { text: string }).text));

const running = new Map<Name, Promise<Browser>>();
export async function closeBrowsers(): Promise<void> {
  for (const b of running.values()) await (await b).close();
  running.clear();
}

export async function openStage(name: Name, boot: Boot = {}, o: { careful?: boolean; calm?: boolean; width?: number; height?: number; dpr?: number } = {}): Promise<Stand> {
  let b = running.get(name);
  if (!b) running.set(name, (b = name === "webkit" ? webkit.launch() : chromium.launch({ channel: "chrome" })));
  const context = await (await b).newContext({ viewport: { width: o.width ?? 412, height: o.height ?? 800 }, deviceScaleFactor: o.dpr ?? 2, hasTouch: true, reducedMotion: o.calm ? "reduce" : "no-preference" });
  const js = await bundle();
  // A real address: pages without one have no storage.
  await context.route("http://stage.test/", (r) =>
    r.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden}#stage{position:fixed;inset:0}</style><div id="stage"></div>` }),
  );
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.stack ?? e.message));
  await page.goto("http://stage.test/");
  if (o.careful !== undefined) await page.evaluate((ok) => localStorage.setItem("freedomscan.stage.gpu", JSON.stringify([navigator.userAgent, ok])), !o.careful);
  await page.addScriptTag({ content: js });
  await page.evaluate((x) => (window as unknown as { lab: Lab }).lab.boot(x), boot);
  const cdp: CDPSession | null = name === "chrome" ? await context.newCDPSession(page) : null;

  const s: Stand = {
    page,
    lab: (f) => page.evaluate(`(${f.toString()})(window.lab)`) as never,
    at: (x, y) =>
      page.evaluate(
        ([x, y]) => {
          const v = (window as unknown as { lab: Lab }).lab.view();
          return [v.x + x * v.s, v.y + y * v.s] as const;
        },
        [x, y] as const,
      ),
    async fingers(type, now, changed) {
      if (cdp) {
        // Chrome takes real touches, with everything the browser does to them.
        await cdp.send("Input.dispatchTouchEvent", { type: type === "start" ? "touchStart" : type === "move" ? "touchMove" : "touchEnd", touchPoints: now.map((f) => ({ x: f.x, y: f.y, id: f.id, radiusX: 10, radiusY: 10, force: 0.5 })) });
      } else {
        const list = type === "move" ? now : [changed];
        for (const f of list) await page.evaluate(([t, i, x, y]) => (window as unknown as { lab: Lab }).lab.pointer(t, i, x, y), [`pointer${type === "start" ? "down" : type === "move" ? "move" : "up"}`, f.id + 1, f.x, f.y] as const);
      }
    },
    async drag(points, { ms = 12, hold = 0 } = {}) {
      const f = (p: At): Finger => ({ id: 0, x: p[0], y: p[1] });
      const first = f(points[0] as At);
      await s.fingers("start", [first], first);
      for (const p of points.slice(1)) {
        await page.waitForTimeout(ms);
        await s.fingers("move", [f(p)], f(p));
      }
      if (hold) await page.waitForTimeout(hold);
      await s.fingers("end", [], f(points[points.length - 1] as At));
    },
    async pinch(a, b, steps = 12) {
      const on = (id: number, p: readonly [At, At], t: number): Finger => ({ id, x: p[0][0] + (p[1][0] - p[0][0]) * t, y: p[0][1] + (p[1][1] - p[0][1]) * t });
      await s.fingers("start", [on(0, a, 0)], on(0, a, 0));
      await s.fingers("start", [on(0, a, 0), on(1, b, 0)], on(1, b, 0));
      for (let i = 1; i <= steps; i++) {
        await page.waitForTimeout(12);
        await s.fingers("move", [on(0, a, i / steps), on(1, b, i / steps)], on(0, a, i / steps));
      }
      await page.waitForTimeout(80);
      if (cdp) await s.fingers("end", [], on(0, a, 1));
      else for (const f of [on(0, a, 1), on(1, b, 1)]) await s.fingers("end", [], f);
    },
    async tap(p) {
      const f = { id: 0, x: p[0], y: p[1] };
      await s.fingers("start", [f], f);
      await page.waitForTimeout(20);
      await s.fingers("end", [], f);
    },
    wait: (ms) => page.waitForTimeout(ms),
    rest: () => page.waitForTimeout(450),
    async close() {
      await context.close();
      if (errors.length > 0) throw new Error(`errors in the page:\n${errors.join("\n")}`);
    },
  };
  return s;
}

export const line = (a: At, b: At, n = 12): At[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n] as const);
