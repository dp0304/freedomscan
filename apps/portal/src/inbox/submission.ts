import type { Submission } from "@freedomscan/schema";
import { isPortalError } from "../api/errors.ts";
import { RETRY_UPLOAD, withRetry, type RetryEvent, type RetryOptions } from "../api/retry.ts";
import type { PortalApi, SubmissionCreateBody, UploadFile } from "../api/types.ts";

export interface PlannedFile {
  /** Stable per file (`<itemId>#<n>`) so a retry resumes after the last uploaded file. */
  key: string;
  itemId: string;
  file: UploadFile;
}

/** Enough to resume after a failure without creating a second submission or re-sending files. */
export interface Checkpoint {
  submissionId: string;
  uploadToken: string;
  uploaded: string[];
}

export type SendPhase = "creating" | "uploading" | "finishing" | "done";

export interface SendProgress {
  phase: SendPhase;
  /** 1-based index of the file being sent. */
  current: number;
  total: number;
  /** Overall 0..1, weighted by bytes. */
  fraction: number;
  retrying: boolean;
  waitingForNetwork: boolean;
}

export type SendStage = "create" | "upload" | "submit";

export class SendError extends Error {
  constructor(
    readonly stage: SendStage,
    override readonly cause: unknown,
    readonly checkpoint: Checkpoint | null,
    readonly fileKey?: string,
  ) {
    super(cause instanceof Error ? cause.message : `send failed at ${stage}`);
    this.name = "SendError";
  }
}

export interface RunOptions {
  checkpoint?: Checkpoint | null;
  onProgress?: (p: SendProgress) => void;
  onCheckpoint?: (c: Checkpoint) => void;
  /** Overrides for tests (sleep/random) or tuning. */
  retry?: Partial<RetryOptions>;
  signal?: AbortSignal;
}

/**
 * Sends a submission: create (with the verification code) → upload each file (retries with
 * backoff, waits for the network, resumes from a checkpoint) → submit (optionally "send me a copy").
 */
export async function runSubmission(
  api: PortalApi,
  token: string,
  body: SubmissionCreateBody & { sendCopyTo?: string },
  files: PlannedFile[],
  opts: RunOptions = {},
): Promise<{ submission: Submission; checkpoint: Checkpoint }> {
  const { sendCopyTo, ...create } = body;
  const total = files.length;
  const totalBytes = files.reduce((n, f) => n + Math.max(1, f.file.blob.size), 0) || 1;
  let sentBytes = 0;
  let current = 0;
  const emit = (phase: SendPhase, fileFraction = 0, flags: { retrying?: boolean; waitingForNetwork?: boolean } = {}) => {
    const curSize = current > 0 ? Math.max(1, files[current - 1]?.file.blob.size ?? 1) : 0;
    const uploaded = phase === "finishing" || phase === "done" ? totalBytes : sentBytes + curSize * fileFraction;
    const fraction = phase === "done" ? 1 : phase === "creating" ? 0 : Math.min(0.97, (uploaded / totalBytes) * 0.95 + (phase === "finishing" ? 0.02 : 0));
    opts.onProgress?.({
      phase,
      current,
      total,
      fraction,
      retrying: Boolean(flags.retrying),
      waitingForNetwork: Boolean(flags.waitingForNetwork),
    });
  };
  const retryFlags = (phase: SendPhase) => (e: RetryEvent) => emit(phase, 0, { retrying: true, waitingForNetwork: e.waitingForNetwork });
  const base: Partial<RetryOptions> = { signal: opts.signal, waitForOnline: true, ...opts.retry };

  // 1. Create (or resume).
  let checkpoint = opts.checkpoint ?? null;
  if (!checkpoint) {
    emit("creating");
    try {
      const created = await withRetry(() => api.createSubmission(token, create), {
        attempts: 3,
        baseMs: 800,
        maxMs: 5000,
        onRetry: retryFlags("creating"),
        ...base,
      });
      checkpoint = { submissionId: created.submissionId, uploadToken: created.uploadToken, uploaded: [] };
      opts.onCheckpoint?.(checkpoint);
    } catch (e) {
      throw new SendError("create", e, null);
    }
  }
  const cp = checkpoint;

  // 2. Upload every file not sent yet.
  for (const [i, f] of files.entries()) {
    current = i + 1;
    if (cp.uploaded.includes(f.key)) {
      sentBytes += Math.max(1, f.file.blob.size);
      continue;
    }
    emit("uploading");
    try {
      await withRetry(
        () => api.uploadSubmissionFile(token, cp.submissionId, cp.uploadToken, f.itemId, f.file, { onProgress: (x) => emit("uploading", x), signal: opts.signal }),
        { ...RETRY_UPLOAD, onRetry: retryFlags("uploading"), ...base },
      );
    } catch (e) {
      throw new SendError("upload", e, { ...cp, uploaded: [...cp.uploaded] }, f.key);
    }
    sentBytes += Math.max(1, f.file.blob.size);
    cp.uploaded = [...cp.uploaded, f.key];
    opts.onCheckpoint?.({ ...cp });
  }

  // 3. Submit. A `conflict` after a dropped response means the first attempt already went through.
  emit("finishing");
  let retried = false;
  try {
    const submission = await withRetry(
      async () => {
        try {
          return await api.submitSubmission(token, cp.submissionId, cp.uploadToken, sendCopyTo ? { sendCopyTo } : {});
        } catch (e) {
          if (retried && isPortalError(e) && e.code === "conflict") return null;
          throw e;
        }
      },
      {
        attempts: 4,
        baseMs: 1000,
        maxMs: 8000,
        ...base,
        onRetry: (ev) => {
          retried = true;
          retryFlags("finishing")(ev);
        },
      },
    );
    emit("done");
    return {
      submission: submission ?? {
        id: cp.submissionId,
        inboxLinkId: "",
        senderName: create.senderName,
        verified: Boolean(create.verificationCode),
        files: [],
        status: "submitted",
        createdAt: new Date().toISOString(),
        submittedAt: new Date().toISOString(),
      },
      checkpoint: cp,
    };
  } catch (e) {
    throw new SendError("submit", e, { ...cp });
  }
}
