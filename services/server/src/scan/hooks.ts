import type { ServerConfig } from "../config.ts";

/**
 * Upload safety hooks (§8.12 安全, §9.4 內容安全, §9.5).
 * - VirusScanner: every inbox / hand-off upload. Dev implementation detects the EICAR test string;
 *   production deployments plug in ClamAV or a cloud scanner behind this interface.
 * - ContentModerator: CN edition — public share content and inbox uploads go through content review.
 */
export interface ScanResult {
  clean: boolean;
  signature?: string;
}
export interface VirusScanner {
  scan(bytes: Uint8Array, info: { fileName: string; mime: string }): Promise<ScanResult>;
}

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}
export interface ContentModerator {
  check(input: { kind: "share" | "inbox_upload"; fileName?: string; text?: string; bytes?: Uint8Array }): Promise<ModerationResult>;
}

/** The standard anti-virus test file (https://www.eicar.org). Split so this source isn't flagged. */
const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$" + "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

export class EicarScanner implements VirusScanner {
  async scan(bytes: Uint8Array): Promise<ScanResult> {
    const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
    return text.includes(EICAR) ? { clean: false, signature: "EICAR-Test-File" } : { clean: true };
  }
}

export class NoopScanner implements VirusScanner {
  async scan(): Promise<ScanResult> {
    return { clean: true };
  }
}

export class AllowAllModerator implements ContentModerator {
  async check(): Promise<ModerationResult> {
    return { allowed: true };
  }
}

/** POSTs a JSON description (+ base64 bytes when present) to a moderation service; expects { allowed, reason? }. */
export class WebhookModerator implements ContentModerator {
  constructor(private readonly url: string) {}
  async check(input: { kind: string; fileName?: string; text?: string; bytes?: Uint8Array }): Promise<ModerationResult> {
    const r = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: input.kind,
        fileName: input.fileName,
        text: input.text?.slice(0, 20_000),
        bytes: input.bytes ? Buffer.from(input.bytes).toString("base64") : undefined,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) return { allowed: false, reason: "moderation_unavailable" };
    const body = (await r.json()) as { allowed?: unknown; reason?: unknown };
    return { allowed: body.allowed === true, reason: typeof body.reason === "string" ? body.reason : undefined };
  }
}

export const EICAR_TEST_STRING = EICAR;

export function createScanHooks(config: ServerConfig): { scanner: VirusScanner; moderator: ContentModerator } {
  return {
    scanner: config.virusScanner === "eicar" ? new EicarScanner() : new NoopScanner(),
    moderator: config.moderation.kind === "webhook" ? new WebhookModerator(config.moderation.webhookUrl!) : new AllowAllModerator(),
  };
}
