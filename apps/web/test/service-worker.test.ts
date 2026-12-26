import { describe, expect, it } from "vitest";

const [template] = Object.values(import.meta.glob<string>("../sw/sw.template.js", { query: "?raw", import: "default", eager: true }));
const SCOPE = "https://scan.example/";

/** The service worker in a small stand-in of a browser: one cache, a network that can be switched off. */
async function worker() {
  const on: Record<string, (event: unknown) => void> = {};
  const kept = new Map<string, Response>();
  const address = (r: string | { url: string }) => (typeof r === "string" ? r : r.url);
  const net = { off: false };
  const fetch = async (r: string | { url: string }) => {
    if (net.off) throw new TypeError("offline");
    const { pathname } = new URL(address(r));
    const [body, type, status] = pathname.endsWith(".txt") ? ["LICENCES", "text/plain; charset=utf-8", 200] : pathname === "/broken" ? ["<h1>Down</h1>", "text/html", 502] : /\/(?:assets|pdfjs)\//.test(pathname) ? ["js", "text/javascript", 200] : ["<title>The app</title>", "text/html; charset=utf-8", 200];
    return new Response(body as string, { status: status as number, headers: { "content-type": type as string } });
  };
  const cache = { addAll: async (list: string[]) => void (await Promise.all(list.map(async (u) => kept.set(u, await fetch(u))))), put: async (r: string | { url: string }, res: Response) => void kept.set(address(r), res) };
  const caches = { open: async () => cache, keys: async () => [], delete: async () => true, match: async (r: string | { url: string }) => kept.get(address(r))?.clone() };
  const self = { registration: { scope: SCOPE }, addEventListener: (name: string, fn: (event: unknown) => void) => (on[name] = fn), skipWaiting: () => undefined, clients: { claim: () => undefined } };
  new Function("self", "caches", "fetch", template!.replace("__PRECACHE__", JSON.stringify({ version: "1", files: ["assets/a.js"] })))(self, caches, fetch);
  let ready: Promise<unknown> = Promise.resolve();
  on["install"]!({ waitUntil: (p: Promise<unknown>) => (ready = p) });
  await ready;
  /** Opens an address the way a tab does, or (`mode`) asks for a file of the page; null: the service worker leaves it to the browser. */
  const go = async (path: string, mode = "navigate") => {
    let answer: Promise<Response> | null = null;
    on["fetch"]!({ request: { url: new URL(path, SCOPE).href, method: "GET", mode }, respondWith: (p: Promise<Response>) => (answer = p) });
    const text = answer && (await (await (answer as Promise<Response>)).text());
    await new Promise((r) => setTimeout(r));
    return text;
  };
  return { go, net };
}

describe("the service worker", () => {
  it("opens the app without a network", async () => {
    const { go, net } = await worker();
    net.off = true;
    expect(await go("/documents")).toContain("The app");
  });

  it("keeps neither the licence texts nor an error page as the app", async () => {
    const { go, net } = await worker();
    expect(await go("/licences.txt")).toBe("LICENCES");
    expect(await go("/broken")).toContain("Down");
    net.off = true;
    expect(await go("/")).toContain("The app");
  });

  it("keeps the tables a paper needed, for the next time without a network", async () => {
    const { go, net } = await worker();
    await go("/pdfjs/cmaps/UniGB-UCS2-H.bcmap", "cors");
    net.off = true;
    expect(await go("/pdfjs/cmaps/UniGB-UCS2-H.bcmap", "cors")).toBe("js");
    await expect(go("/pdfjs/cmaps/never-asked-for.bcmap", "cors")).rejects.toThrow("offline");
  });

  it("leaves the pages of a server that are not the app alone", async () => {
    const { go } = await worker();
    expect(await go("/s/abc")).toBeNull();
  });
});
