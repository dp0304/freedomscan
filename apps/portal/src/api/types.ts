import type { PublicInboxView, PublicShareView, RouteBody, RouteResponse, Submission } from "@freedomscan/schema";

/** A file ready to send: one item's PDF, or a JPEG page when PDF building is unavailable. */
export interface UploadFile {
  blob: Blob;
  fileName: string;
  mimeType: "application/pdf" | "image/jpeg" | "image/png";
  pages: number;
}

export interface UploadOptions {
  /** 0..1 for this file (XHR upload progress; fetch fallback reports 0 then 1). */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export type ShareUnlockBody = RouteBody<"POST /v1/public/share/:token/unlock">;
export type InboxVerifyBody = RouteBody<"POST /v1/public/inbox/:token/verify/start">;
export type SubmissionCreateBody = RouteBody<"POST /v1/public/inbox/:token/submissions">;
export type SubmissionCreated = RouteResponse<"POST /v1/public/inbox/:token/submissions">;
export type HandoffStatus = RouteResponse<"GET /v1/public/handoff/:id">;

/**
 * Everything the portal needs from the server: exactly the `/v1/public/*` routes of `ApiRoutes`.
 * Implemented over HTTP (`http.ts`) and by fixtures (`demo.ts`). Calls make ONE attempt;
 * callers decide retry policy (`retry.ts`) because only they know what is safe to repeat.
 */
export interface PortalApi {
  getShare(token: string, signal?: AbortSignal): Promise<PublicShareView>;
  unlockShare(token: string, body: ShareUnlockBody): Promise<PublicShareView>;
  reportShare(token: string, reason: string): Promise<void>;

  getInbox(token: string, signal?: AbortSignal): Promise<PublicInboxView>;
  startInboxVerification(token: string, body: InboxVerifyBody): Promise<void>;
  createSubmission(token: string, body: SubmissionCreateBody): Promise<SubmissionCreated>;
  uploadSubmissionFile(
    token: string,
    submissionId: string,
    uploadToken: string,
    itemId: string,
    file: UploadFile,
    opts?: UploadOptions,
  ): Promise<Submission>;
  submitSubmission(token: string, submissionId: string, uploadToken: string, body: { sendCopyTo?: string }): Promise<Submission>;

  getHandoff(id: string, signal?: AbortSignal): Promise<HandoffStatus>;
  uploadHandoffFile(id: string, file: UploadFile, opts?: UploadOptions): Promise<{ fileId: string }>;
  finishHandoff(id: string): Promise<void>;
  /** Best-effort "done" when the page is closed without tapping Finish (navigator.sendBeacon). */
  finishHandoffBeacon?(id: string): void;
}
