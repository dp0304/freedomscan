import type { Submission } from "@freedomscan/schema";
import { describe, expect, it, vi } from "vitest";
import { PortalError } from "../src/api/errors.ts";
import type { PortalApi } from "../src/api/types.ts";
import { runSubmission, SendError, type PlannedFile, type SendProgress } from "../src/inbox/submission.ts";
import { fakeUpload } from "./helpers.tsx";

const FAST = { sleep: () => Promise.resolve(), waitForOnline: false };

const submission = (id: string): Submission => ({
  id,
  inboxLinkId: "inbox_1",
  senderName: "Ann",
  verified: true,
  files: [],
  status: "submitted",
  createdAt: "2026-12-21T00:00:00.000Z",
  submittedAt: "2026-12-21T00:00:01.000Z",
});

function mockApi() {
  const calls: string[] = [];
  const api = {
    createSubmission: vi.fn(async (_token: string, body: { senderName: string }) => {
      calls.push(`create:${body.senderName}`);
      return { submissionId: "sub_1", uploadToken: "upl_1" };
    }),
    uploadSubmissionFile: vi.fn(async (_t: string, _s: string, _u: string, itemId: string, file: { fileName: string }, o?: { onProgress?: (f: number) => void }) => {
      o?.onProgress?.(0.5);
      calls.push(`upload:${itemId}:${file.fileName}`);
      return submission("sub_1");
    }),
    submitSubmission: vi.fn(async () => {
      calls.push("submit");
      return submission("sub_1");
    }),
  };
  return { api, calls, portal: api as unknown as PortalApi };
}

const FILES: PlannedFile[] = [
  { key: "id#0", itemId: "id", file: fakeUpload("ID card") },
  { key: "pay#0", itemId: "pay", file: fakeUpload("Payslips") },
  { key: "pay#1", itemId: "pay", file: fakeUpload("Payslips 2") },
];

describe("runSubmission", () => {
  it("creates the submission, uploads each item's file, then submits", async () => {
    const { api, calls, portal } = mockApi();
    const progress: SendProgress[] = [];
    const checkpoints: string[][] = [];
    const res = await runSubmission(portal, "tok", { senderName: "Ann", email: "ann@example.com", verificationCode: "123456", sendCopyTo: "ann@example.com" }, FILES, {
      retry: FAST,
      onProgress: (p) => progress.push(p),
      onCheckpoint: (c) => checkpoints.push(c.uploaded),
    });

    expect(calls).toEqual(["create:Ann", "upload:id:ID card.pdf", "upload:pay:Payslips.pdf", "upload:pay:Payslips 2.pdf", "submit"]);
    expect(api.createSubmission).toHaveBeenCalledWith("tok", { senderName: "Ann", email: "ann@example.com", verificationCode: "123456" });
    expect(api.uploadSubmissionFile.mock.calls[0]?.slice(0, 4)).toEqual(["tok", "sub_1", "upl_1", "id"]);
    expect(api.submitSubmission).toHaveBeenCalledWith("tok", "sub_1", "upl_1", { sendCopyTo: "ann@example.com" });
    expect(res.submission.id).toBe("sub_1");
    expect(checkpoints).toEqual([[], ["id#0"], ["id#0", "pay#0"], ["id#0", "pay#0", "pay#1"]]);

    const phases = [...new Set(progress.map((p) => p.phase))];
    expect(phases).toEqual(["creating", "uploading", "finishing", "done"]);
    const fractions = progress.map((p) => p.fraction);
    expect(fractions.every((f, i) => i === 0 || f >= fractions[i - 1]!)).toBe(true);
    expect(progress.at(-1)).toMatchObject({ phase: "done", fraction: 1, current: 3, total: 3 });
  });

  it("retries a dropped upload and reports that it is retrying", async () => {
    const { api, portal } = mockApi();
    const ok = api.uploadSubmissionFile.getMockImplementation()!;
    let failures = 2;
    api.uploadSubmissionFile.mockImplementation(async (...args) => {
      if (args[3] === "pay" && failures-- > 0) throw new PortalError("network", "offline");
      return ok(...args);
    });
    const progress: SendProgress[] = [];
    await runSubmission(portal, "tok", { senderName: "Ann" }, FILES.slice(0, 2), { retry: FAST, onProgress: (p) => progress.push(p) });
    expect(api.uploadSubmissionFile).toHaveBeenCalledTimes(4);
    expect(progress.some((p) => p.phase === "uploading" && p.retrying)).toBe(true);
    expect(api.submitSubmission).toHaveBeenCalledTimes(1);
  });

  it("stops on a rejected file and keeps a checkpoint to resume from", async () => {
    const { api, portal } = mockApi();
    const ok = api.uploadSubmissionFile.getMockImplementation()!;
    api.uploadSubmissionFile.mockImplementation(async (...args) => {
      if (args[3] === "pay") throw new PortalError("validation", "unsupported type", { status: 415 });
      return ok(...args);
    });
    const err = await runSubmission(portal, "tok", { senderName: "Ann" }, FILES, { retry: FAST }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SendError);
    const e = err as SendError;
    expect(e.stage).toBe("upload");
    expect(e.fileKey).toBe("pay#0");
    expect(e.checkpoint).toEqual({ submissionId: "sub_1", uploadToken: "upl_1", uploaded: ["id#0"] });
    expect((e.cause as PortalError).code).toBe("validation");
    expect(api.uploadSubmissionFile).toHaveBeenCalledTimes(2); // not retried
    expect(api.submitSubmission).not.toHaveBeenCalled();
  });

  it("resumes from a checkpoint without creating a second submission or re-sending files", async () => {
    const { api, calls, portal } = mockApi();
    await runSubmission(portal, "tok", { senderName: "Ann" }, FILES, {
      retry: FAST,
      checkpoint: { submissionId: "sub_1", uploadToken: "upl_1", uploaded: ["id#0", "pay#0"] },
    });
    expect(api.createSubmission).not.toHaveBeenCalled();
    expect(calls).toEqual(["upload:pay:Payslips 2.pdf", "submit"]);
  });

  it("treats `conflict` after a retried submit as already submitted", async () => {
    const { api, portal } = mockApi();
    api.submitSubmission
      .mockImplementationOnce(async () => {
        throw new PortalError("timeout", "no response");
      })
      .mockImplementationOnce(async () => {
        throw new PortalError("conflict", "already submitted", { status: 409 });
      });
    const res = await runSubmission(portal, "tok", { senderName: "Ann" }, FILES.slice(0, 1), { retry: FAST });
    expect(api.submitSubmission).toHaveBeenCalledTimes(2);
    expect(res.submission).toMatchObject({ id: "sub_1", status: "submitted", senderName: "Ann" });
  });

  it("reports a wrong verification code at the create step, with nothing to resume", async () => {
    const { api, portal } = mockApi();
    api.createSubmission.mockRejectedValue(new PortalError("verification_required", "wrong code", { status: 403 }));
    const err = (await runSubmission(portal, "tok", { senderName: "Ann", verificationCode: "000000" }, FILES, { retry: FAST }).catch((e: unknown) => e)) as SendError;
    expect(err.stage).toBe("create");
    expect(err.checkpoint).toBeNull();
    expect(api.createSubmission).toHaveBeenCalledTimes(1);
    expect(api.uploadSubmissionFile).not.toHaveBeenCalled();
  });

  it("gives up after the retry budget and keeps what was uploaded", async () => {
    const { api, portal } = mockApi();
    api.uploadSubmissionFile.mockRejectedValue(new PortalError("internal", "boom", { status: 503 }));
    const err = (await runSubmission(portal, "tok", { senderName: "Ann" }, FILES, { retry: FAST }).catch((e: unknown) => e)) as SendError;
    expect(err.stage).toBe("upload");
    expect(err.checkpoint?.uploaded).toEqual([]);
    expect(api.uploadSubmissionFile).toHaveBeenCalledTimes(5);
  });
});
