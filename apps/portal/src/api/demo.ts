import type { Edition, InboxItem, PublicInboxView, PublicShareView, Submission } from "@freedomscan/schema";
import { DEMO_SECRETS } from "./demoData.ts";
import { makeSamplePdf } from "./demoPdf.ts";
import { PortalError } from "./errors.ts";
import type { PortalApi, UploadFile } from "./types.ts";

type FixtureLocale = "en" | "zh-Hant" | "zh-Hans";

interface Fixture {
  owner: string;
  inboxName: string;
  items: InboxItem[];
  shareTitle: string;
  watermark: string;
}

const FIXTURES: Record<FixtureLocale, Fixture> = {
  en: {
    owner: "Anna Lee",
    inboxName: "Rental application – 12 Oak St",
    items: [
      { id: "id", name: "Photo ID (front and back)", required: true, suggestedMode: "id_card", maxPages: 2 },
      { id: "paystubs", name: "Last 3 pay stubs", required: true, maxPages: 6 },
      { id: "bank", name: "Bank statements, last 2 months", required: true, maxPages: 10 },
      { id: "reference", name: "Reference letter from your previous landlord", required: false, maxPages: 3, description: "Only if you have one." },
    ],
    shareTitle: "Lease agreement – 12 Oak St",
    watermark: "For Anna Lee only",
  },
  "zh-Hant": {
    owner: "李安娜",
    inboxName: "租屋申請 – 橡樹街 12 號",
    items: [
      { id: "id", name: "有照片的證件（正反面）", required: true, suggestedMode: "id_card", maxPages: 2 },
      { id: "paystubs", name: "最近 3 張薪資單", required: true, maxPages: 6 },
      { id: "bank", name: "最近 2 個月的銀行對帳單", required: true, maxPages: 10 },
      { id: "reference", name: "前房東推薦信", required: false, maxPages: 3, description: "有的話再交。" },
    ],
    shareTitle: "租約 – 橡樹街 12 號",
    watermark: "僅供李安娜使用",
  },
  "zh-Hans": {
    owner: "李安娜",
    inboxName: "租房申请 – 橡树街 12 号",
    items: [
      { id: "id", name: "身份证（正反面）", required: true, suggestedMode: "id_card", maxPages: 2 },
      { id: "paystubs", name: "最近 3 个月的工资条", required: true, maxPages: 6 },
      { id: "bank", name: "最近 2 个月的银行流水", required: true, maxPages: 10 },
      { id: "reference", name: "前房东推荐信", required: false, maxPages: 3, description: "有的话再交。" },
    ],
    shareTitle: "租房合同 – 橡树街 12 号",
    watermark: "仅供李安娜使用",
  },
};

export interface DemoApiOptions {
  edition: Edition;
  locale: string;
  /** Simulated network latency (ms). Tests pass 0. */
  latencyMs?: number;
  now?: () => Date;
}

const DAY = 86_400_000;

function fixtureFor(locale: string): Fixture {
  return FIXTURES[(locale in FIXTURES ? locale : "en") as FixtureLocale];
}

function isoDay(now: Date, days: number): string {
  return new Date(now.getTime() + days * DAY).toISOString();
}

/** `YYYY-MM-DD` where the reader is. */
function localDay(d: Date): string {
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/**
 * In-memory fixture server for previews (`?demo=1` or no API configured). Nothing leaves the page.
 * Token suffixes select states — see `DEMO_LINKS`.
 */
export function createDemoApi(opts: DemoApiOptions): PortalApi {
  const fx = fixtureFor(opts.locale);
  const now = opts.now ?? (() => new Date());
  const latency = opts.latencyMs ?? 350;
  const cn = opts.edition === "cn";
  const wait = (ms = latency) => new Promise<void>((r) => setTimeout(r, ms));
  const unlocked = new Set<string>();
  const failedOnce = new Set<string>();
  const submissions = new Map<string, Submission>();
  let pdfUrl: string | null = null;
  let seq = 0;

  const samplePdfUrl = () => {
    if (pdfUrl) return pdfUrl;
    const bytes = makeSamplePdf([
      {
        title: "Lease agreement (sample)",
        lines: [
          "Property: 12 Oak St, Apartment 3",
          "Term: 12 months, starting 2027-02-01",
          "Monthly rent: 1,850.00 USD, due on the 1st",
          "Security deposit: 1,850.00 USD",
          "Notice period: 60 days before the end of the term",
          "This is a demo document generated in your browser.",
        ],
      },
      {
        title: "Signatures (sample)",
        lines: ["Landlord: Anna Lee", "Tenant: ____________________", "Date: ____________________"],
      },
    ]);
    const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
    pdfUrl = typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : "about:blank";
    return pdfUrl;
  };

  const shareLock = (token: string): PublicShareView["lockKind"] | undefined => {
    if (token === "demo-password") return "password";
    if (token === "demo-code") return "extraction_code";
    if (token === "demo-email") return "email";
    if (cn && token === "demo") return "extraction_code"; // CN default: 4-char code (§8.11)
    return undefined;
  };

  const shareView = (token: string, open: boolean): PublicShareView => {
    const viewOnly = token === "demo-viewonly";
    const lockKind = shareLock(token);
    const locked = Boolean(lockKind) && !open;
    const day = localDay(now());
    return {
      title: fx.shareTitle,
      ownerDisplayName: fx.owner,
      expiresAt: isoDay(now(), 6),
      locked,
      ...(lockKind ? { lockKind } : {}),
      allowDownload: !viewOnly,
      ...(locked ? {} : { documents: [{ id: "doc_demo", title: fx.shareTitle, pages: 2, fileUrl: samplePdfUrl() }] }),
      ...(viewOnly ? { watermarkText: `${fx.watermark} · ${day}` } : {}),
      poweredBy: true,
    };
  };

  const shareGate = (token: string) => {
    if (token === "demo-expired") throw new PortalError("gone", "This link has expired.", { status: 410 });
    if (token === "demo-missing") throw new PortalError("not_found", "Not found.", { status: 404 });
  };

  const inboxView = (token: string): PublicInboxView => {
    if (token === "demo-missing") throw new PortalError("not_found", "Not found.", { status: 404 });
    const closedReason =
      token === "demo-expired" ? "expired" : token === "demo-full" ? "full" : token === "demo-revoked" ? "revoked" : undefined;
    const verification: PublicInboxView["verification"] =
      token === "demo-verify" ? (cn ? "phone" : "email") : cn && token === "demo" ? "phone" : "none";
    return {
      name: fx.inboxName,
      ownerDisplayName: fx.owner,
      expiresAt: isoDay(now(), closedReason === "expired" ? -2 : 25),
      items: fx.items,
      verification,
      closed: Boolean(closedReason),
      ...(closedReason ? { closedReason } : {}),
    };
  };

  async function simulateUpload(key: string, flaky: boolean, file: UploadFile, onProgress?: (f: number) => void) {
    if (flaky && !failedOnce.has(key)) {
      failedOnce.add(key);
      await wait();
      throw new PortalError("network", "demo: simulated dropped connection");
    }
    const steps = 5;
    for (let i = 1; i <= steps; i++) {
      await wait(Math.max(0, Math.round(latency / 2)));
      onProgress?.(i / steps);
    }
    return file;
  }

  return {
    async getShare(token) {
      await wait();
      shareGate(token);
      return shareView(token, unlocked.has(token));
    },
    async unlockShare(token, body) {
      await wait();
      shareGate(token);
      const kind = shareLock(token);
      if (!kind) return shareView(token, true);
      if (kind === "password" && body.password !== DEMO_SECRETS.password) {
        throw new PortalError("password_required", "Wrong password.", { status: 403 });
      }
      if (kind === "extraction_code" && (body.extractionCode ?? "").toUpperCase() !== DEMO_SECRETS.extractionCode) {
        throw new PortalError("password_required", "Wrong code.", { status: 403 });
      }
      if (kind === "email") {
        if (!body.email) throw new PortalError("validation", "Email required.", { status: 400 });
        if (!body.emailCode) return shareView(token, false); // code "sent"
        if (body.emailCode !== DEMO_SECRETS.code) throw new PortalError("verification_required", "Wrong code.", { status: 403 });
      }
      unlocked.add(token);
      return shareView(token, true);
    },
    async reportShare() {
      await wait();
    },

    async getInbox(token) {
      await wait();
      return inboxView(token);
    },
    async startInboxVerification() {
      await wait();
    },
    async createSubmission(token, body) {
      await wait();
      const view = inboxView(token);
      if (view.closed) throw new PortalError("gone", "closed", { status: 410 });
      if (view.verification !== "none" && body.verificationCode !== DEMO_SECRETS.code) {
        throw new PortalError("verification_required", "Wrong code.", { status: 403 });
      }
      const id = `sub_demo_${++seq}`;
      submissions.set(id, {
        id,
        inboxLinkId: `inbox_${token}`,
        senderName: body.senderName,
        ...(body.email ? { senderEmail: body.email } : {}),
        ...(body.phone ? { senderPhone: body.phone } : {}),
        verified: view.verification !== "none",
        files: [],
        status: "in_progress",
        createdAt: now().toISOString(),
        submittedAt: null,
      });
      return { submissionId: id, uploadToken: `upl_${id}` };
    },
    async uploadSubmissionFile(token, submissionId, _uploadToken, itemId, file, o) {
      const sub = submissions.get(submissionId);
      if (!sub) throw new PortalError("not_found", "No such submission.", { status: 404 });
      await simulateUpload(`${submissionId}/${itemId}/${file.fileName}`, token === "demo-flaky", file, o?.onProgress);
      sub.files.push({ itemId, fileName: file.fileName, pages: file.pages, sizeBytes: file.blob.size, scanStatus: "pending" });
      return { ...sub, files: [...sub.files] };
    },
    async submitSubmission(_token, submissionId) {
      await wait();
      const sub = submissions.get(submissionId);
      if (!sub) throw new PortalError("not_found", "No such submission.", { status: 404 });
      sub.status = "submitted";
      sub.submittedAt = now().toISOString();
      return { ...sub, files: [...sub.files] };
    },

    async getHandoff(id) {
      await wait();
      return { valid: id !== "demo-expired", expiresAt: isoDay(now(), id === "demo-expired" ? -1 : 1 / 96) };
    },
    async uploadHandoffFile(id, file, o) {
      await simulateUpload(`handoff/${id}/${file.fileName}`, false, file, o?.onProgress);
      return { fileId: `file_demo_${++seq}` };
    },
    async finishHandoff() {
      await wait();
    },
  };
}
