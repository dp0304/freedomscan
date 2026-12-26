import type { ApiError, PublicShareView, RouteKey, RouteResponse } from "@freedomscan/schema";
import { codeForStatus, parseRetryAfter, PortalError } from "./errors.ts";
import type { PortalApi, UploadFile, UploadOptions } from "./types.ts";

/** Only the no-account routes are reachable from the portal. */
export type PublicRouteKey = Extract<RouteKey, `${string} /v1/public/${string}`>;

/**
 * Same behavior as `splitRouteKey` + `buildPath` in @freedomscan/schema (asserted in tests).
 * Re-implemented here so the portal bundle never pulls in zod with the schema barrel.
 */
export function routeRequest(key: PublicRouteKey, params: Record<string, string> = {}): { method: string; path: string } {
  const i = key.indexOf(" ");
  const template = key.slice(i + 1);
  const path = template.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const v = params[name];
    if (v === undefined) throw new Error(`missing path param :${name}`);
    return encodeURIComponent(v);
  });
  return { method: key.slice(0, i), path };
}

interface RawResponse {
  status: number;
  text: string;
  header(name: string): string | null;
}

export interface HttpApiOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  /** XHR gives upload progress on slow networks; return null to force fetch. */
  createXhr?: () => XMLHttpRequest | null;
  /** JSON calls. */
  timeoutMs?: number;
  /** Abort an upload when no bytes moved for this long (stalled mobile connection). */
  stallMs?: number;
  /** Waiting for the server after the body was fully sent (virus scan, moderation). */
  responseTimeoutMs?: number;
}

function decodeError(res: RawResponse): PortalError {
  let body: Partial<ApiError> | undefined;
  try {
    body = JSON.parse(res.text) as Partial<ApiError>;
  } catch {
    body = undefined;
  }
  const err = body?.error;
  const code = err && typeof err.code === "string" ? err.code : codeForStatus(res.status);
  return new PortalError(code, err?.message || `HTTP ${res.status}`, {
    status: res.status,
    retryAfterMs: parseRetryAfter(res.header("Retry-After")),
    details: err?.details,
  });
}

function decodeJson<T>(res: RawResponse): T {
  if (res.status < 200 || res.status >= 300) throw decodeError(res);
  if (res.status === 204 || res.text === "") return undefined as T;
  try {
    return JSON.parse(res.text) as T;
  } catch {
    throw new PortalError("bad_response", "response is not JSON", { status: res.status });
  }
}

/** Links an optional caller signal with a timeout; `timedOut()` tells the two apart. */
function linkedAbort(signal: AbortSignal | undefined, timeoutMs: number) {
  const ctrl = new AbortController();
  let timedOut = false;
  const onAbort = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          ctrl.abort();
        }, timeoutMs)
      : undefined;
  return {
    signal: ctrl.signal,
    timedOut: () => timedOut,
    dispose() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

export function createHttpApi(opts: HttpApiOptions): PortalApi {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch: typeof fetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const createXhr = opts.createXhr ?? (() => (typeof XMLHttpRequest === "function" ? new XMLHttpRequest() : null));
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const stallMs = opts.stallMs ?? 45_000;
  const responseTimeoutMs = opts.responseTimeoutMs ?? 120_000;

  async function viaFetch(method: string, url: string, init: { body?: BodyInit; headers?: Record<string, string>; signal?: AbortSignal; timeoutMs: number }): Promise<RawResponse> {
    const link = linkedAbort(init.signal, init.timeoutMs);
    try {
      const res = await doFetch(url, {
        method,
        headers: init.headers,
        body: init.body,
        signal: link.signal,
        credentials: "omit",
        cache: "no-store",
      });
      const text = await res.text();
      return { status: res.status, text, header: (n) => res.headers.get(n) };
    } catch (e) {
      if (e instanceof PortalError) throw e;
      if (link.timedOut()) throw new PortalError("timeout", "request timed out");
      if (init.signal?.aborted) throw new PortalError("aborted", "aborted");
      throw new PortalError("network", e instanceof Error ? e.message : "network error");
    } finally {
      link.dispose();
    }
  }

  function viaXhr(xhr: XMLHttpRequest, method: string, url: string, body: FormData, headers: Record<string, string>, o: UploadOptions): Promise<RawResponse> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", onAbort);
        fn();
      };
      const arm = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          xhr.abort();
          finish(() => reject(new PortalError("timeout", "upload stalled")));
        }, ms);
      };
      const onAbort = () => {
        xhr.abort();
        finish(() => reject(new PortalError("aborted", "aborted")));
      };
      xhr.open(method, url, true);
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.withCredentials = false;
      xhr.upload.onprogress = (ev) => {
        arm(stallMs);
        if (ev.lengthComputable && ev.total > 0) o.onProgress?.(Math.min(1, ev.loaded / ev.total));
      };
      // Body fully sent: the server may now scan the file for a while (§8.12 security).
      xhr.upload.onload = () => {
        o.onProgress?.(1);
        arm(responseTimeoutMs);
      };
      xhr.onload = () =>
        finish(() =>
          resolve({ status: xhr.status, text: xhr.responseText ?? "", header: (n) => xhr.getResponseHeader(n) }),
        );
      xhr.onerror = () => finish(() => reject(new PortalError("network", "network error")));
      xhr.ontimeout = () => finish(() => reject(new PortalError("timeout", "upload timed out")));
      xhr.onabort = () => finish(() => reject(new PortalError("aborted", "aborted")));
      if (o.signal?.aborted) return onAbort();
      o.signal?.addEventListener("abort", onAbort, { once: true });
      arm(stallMs);
      xhr.send(body);
    });
  }

  async function json<K extends PublicRouteKey>(
    key: K,
    params: Record<string, string>,
    body?: unknown,
    extra: { headers?: Record<string, string>; signal?: AbortSignal } = {},
  ): Promise<RouteResponse<K>> {
    const { method, path } = routeRequest(key, params);
    const headers: Record<string, string> = { Accept: "application/json", ...extra.headers };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await viaFetch(method, base + path, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers,
      signal: extra.signal,
      timeoutMs,
    });
    return decodeJson<RouteResponse<K>>(res);
  }

  async function upload<K extends PublicRouteKey>(
    key: K,
    params: Record<string, string>,
    form: FormData,
    headers: Record<string, string>,
    o: UploadOptions = {},
  ): Promise<RouteResponse<K>> {
    const { method, path } = routeRequest(key, params);
    const url = base + path;
    const h = { Accept: "application/json", ...headers };
    const xhr = createXhr();
    let res: RawResponse;
    if (xhr) {
      res = await viaXhr(xhr, method, url, form, h, o);
    } else {
      o.onProgress?.(0);
      res = await viaFetch(method, url, { body: form, headers: h, signal: o.signal, timeoutMs: responseTimeoutMs + stallMs });
      o.onProgress?.(1);
    }
    return decodeJson<RouteResponse<K>>(res);
  }

  function fileForm(file: UploadFile, fields: Record<string, string> = {}): FormData {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    // A named File (not a bare Blob) so every engine sends our file name in Content-Disposition.
    const named = typeof File === "function" && !(file.blob instanceof File && file.blob.name === file.fileName);
    form.append("file", named ? new File([file.blob], file.fileName, { type: file.mimeType }) : file.blob, file.fileName);
    return form;
  }

  /** The server names its files by the address it was set up with; the way that got us here is the one that works. */
  const here = (view: PublicShareView): PublicShareView =>
    view.documents ? { ...view, documents: view.documents.map((d) => ({ ...d, fileUrl: d.fileUrl.replace(/^https?:\/\/[^/]+(?=\/v1\/files\/)/, base) })) } : view;

  return {
    getShare: async (token, signal) => here(await json("GET /v1/public/share/:token", { token }, undefined, { signal })),
    unlockShare: async (token, body) => here(await json("POST /v1/public/share/:token/unlock", { token }, body)),
    async reportShare(token, reason) {
      await json("POST /v1/public/share/:token/report", { token }, { reason });
    },

    getInbox: (token, signal) => json("GET /v1/public/inbox/:token", { token }, undefined, { signal }),
    async startInboxVerification(token, body) {
      await json("POST /v1/public/inbox/:token/verify/start", { token }, body);
    },
    createSubmission: (token, body) => json("POST /v1/public/inbox/:token/submissions", { token }, body),
    uploadSubmissionFile: (token, submissionId, uploadToken, itemId, file, o) =>
      upload(
        "POST /v1/public/inbox/:token/submissions/:submissionId/files",
        { token, submissionId },
        fileForm(file, { itemId }),
        { "X-Upload-Token": uploadToken },
        o,
      ),
    submitSubmission: (token, submissionId, uploadToken, body) =>
      json("POST /v1/public/inbox/:token/submissions/:submissionId/submit", { token, submissionId }, body, {
        headers: { "X-Upload-Token": uploadToken },
      }),

    getHandoff: (id, signal) => json("GET /v1/public/handoff/:id", { id }, undefined, { signal }),
    uploadHandoffFile: (id, file, o) => upload("POST /v1/public/handoff/:id/files", { id }, fileForm(file), {}, o),
    async finishHandoff(id) {
      await json("POST /v1/public/handoff/:id/done", { id });
    },
    finishHandoffBeacon(id) {
      const { path } = routeRequest("POST /v1/public/handoff/:id/done", { id });
      try {
        navigator.sendBeacon?.(base + path);
      } catch {
        /* best effort */
      }
    },
  };
}
