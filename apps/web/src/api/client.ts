import {
  buildPath,
  splitRouteKey,
  type ApiError,
  type RouteBody,
  type RouteKey,
  type RouteParams,
  type RouteQuery,
  type RouteResponse,
} from "@freedomscan/schema";
import { ApiRequestError } from "../lib/errors.ts";

/** Request parts for a route. Keys absent from the contract are typed `never`. */
export interface RouteRequest<K extends RouteKey> {
  params?: RouteParams<K>;
  query?: RouteQuery<K>;
  body?: RouteBody<K>;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export interface ApiClientOptions {
  /** e.g. "https://scan.example.org" (from VITE_API_BASE_URL or Settings › Account). */
  baseUrl: string;
  getToken?: () => string | null;
  onUnauthorized?: () => void;
  fetch?: typeof fetch;
}

/**
 * Serializes a query object: primitives as-is, arrays of primitives as repeated keys
 * (`types=receipt&types=bill`), objects/arrays of objects as JSON (`filters=[…]`).
 * ASSUMPTION (contract): the server parses `filters` in GET /v1/search as JSON.
 */
export function toSearchParams(query: Record<string, unknown> | undefined): URLSearchParams {
  const sp = new URLSearchParams();
  if (!query) return sp;
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (value.some((v) => typeof v === "object" && v !== null)) sp.set(key, JSON.stringify(value));
      else for (const v of value) sp.append(key, String(v));
    } else if (typeof value === "object") {
      sp.set(key, JSON.stringify(value));
    } else {
      sp.set(key, String(value));
    }
  }
  return sp;
}

/**
 * Typed fetch wrapper over `ApiRoutes` (packages/schema/src/api.ts):
 *   await api.call("GET /v1/documents/:id", { params: { id } })
 * Errors become `ApiRequestError` (status + ApiErrorCode). Network failures → code "network".
 */
export class ApiClient {
  readonly baseUrl: string;
  private readonly opts: ApiClientOptions;

  constructor(opts: ApiClientOptions) {
    this.opts = opts;
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
  }

  url<K extends RouteKey>(key: K, req: Pick<RouteRequest<K>, "params" | "query"> = {}): string {
    const { path } = splitRouteKey(key);
    const filled = buildPath(path, (req.params ?? {}) as Record<string, string | number>);
    const qs = toSearchParams(req.query as Record<string, unknown> | undefined).toString();
    return `${this.baseUrl}${filled}${qs ? `?${qs}` : ""}`;
  }

  private async fetch(url: string, init: RequestInit): Promise<Response> {
    const doFetch = this.opts.fetch ?? fetch.bind(globalThis);
    try {
      return await doFetch(url, init);
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      throw new ApiRequestError(0, "network", (e as Error)?.message ?? "Network error");
    }
  }

  /**
   * A link to a file that the server has signed, under the address this browser knows the server by. The server names
   * its own (`PUBLIC_BASE_URL`), which at home may be another one than that of the Wi-Fi.
   */
  link(signed: string): string {
    const file = /\/v1\/files\/.*$/.exec(signed)?.[0];
    return file ? `${this.baseUrl}${file}` : new URL(signed, `${this.baseUrl}/`).toString();
  }

  /** What such a link leads to. */
  async file(signed: string, signal?: AbortSignal): Promise<Uint8Array> {
    const res = await this.fetch(this.link(signed), signal ? { signal } : {});
    if (!res.ok) throw new ApiRequestError(res.status, res.status === 404 || res.status === 410 ? "not_found" : "internal", res.statusText);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Whether anything answers at this address, even if the browser may not show us what. */
  async answers(): Promise<boolean> {
    try {
      await this.fetch(this.url("GET /v1/health"), { mode: "no-cors", cache: "no-store" });
      return true;
    } catch {
      return false;
    }
  }

  /** What an answer says besides its body, e.g. the address of the calendar feed. */
  async header<K extends RouteKey>(key: K, name: string, req: RouteRequest<K> = {}): Promise<string | null> {
    return (await this.send(key, req)).headers.get(name);
  }

  async call<K extends RouteKey>(key: K, req: RouteRequest<K> = {}): Promise<RouteResponse<K>> {
    const res = await this.send(key, req);
    if (res.status === 204) return undefined as RouteResponse<K>;
    const type = res.headers.get("content-type") ?? "";
    if (type.includes("application/json")) return (await res.json()) as RouteResponse<K>;
    if (type.includes("application/pdf") || type.startsWith("image/")) return (await res.arrayBuffer()) as RouteResponse<K>;
    return (await res.text()) as RouteResponse<K>;
  }

  /** An answer that is not an error; those are thrown. */
  private async send<K extends RouteKey>(key: K, req: RouteRequest<K>): Promise<Response> {
    const { method } = splitRouteKey(key);
    const url = this.url(key, req);
    const headers: Record<string, string> = { Accept: "application/json", ...req.headers };
    const token = this.opts.getToken?.();
    if (token) headers.Authorization = `Bearer ${token}`;
    let body: BodyInit | undefined;
    if (req.body !== undefined) {
      if (typeof FormData !== "undefined" && req.body instanceof FormData) body = req.body;
      else {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(req.body);
      }
    }
    const res = await this.fetch(url, { method, headers, body, signal: req.signal });
    if (!res.ok) {
      let payload: ApiError | null = null;
      try {
        payload = (await res.json()) as ApiError;
      } catch {
        payload = null;
      }
      if (res.status === 401) this.opts.onUnauthorized?.();
      const code = payload?.error?.code ?? (res.status === 404 ? "not_found" : res.status === 401 ? "unauthorized" : "internal");
      throw new ApiRequestError(res.status, code, payload?.error?.message ?? res.statusText, payload?.error?.details);
    }
    return res;
  }
}
