import { LIMITS, type InboxItem } from "@freedomscan/schema";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEMO_SECRETS } from "../src/api/demoData.ts";
import { PortalError } from "../src/api/errors.ts";
import InboxPage from "../src/inbox/InboxPage.tsx";
import { fakeUpload, msg, renderWithApp, shortInboxApi } from "./helpers.tsx";

// Decoding photos and building PDFs need real canvas/codecs; both have their own unit tests.
vi.mock("../src/capture/cleanup.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/capture/cleanup.ts")>()),
  photoToPage: vi.fn(async (blob: Blob) => ({ plain: { blob, width: 1200, height: 1600 }, scan: null })),
}));
vi.mock("../src/capture/buildPdf.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/capture/buildPdf.ts")>()),
  buildUploads: vi.fn(async (name: string, pages: unknown[]) => ({ files: [fakeUpload(name, pages.length)], usedFallback: false })),
}));

const OWNER = "Anna Lee";
const ITEMS: InboxItem[] = [
  { id: "id", name: "Photo ID", required: true, maxPages: 2 },
  { id: "reference", name: "Reference letter", required: false },
];

function pick(name: string) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][multiple]');
  if (!input) throw new Error("no file input");
  fireEvent.change(input, { target: { files: [new File(["jpeg"], name, { type: "image/jpeg" })] } });
}

async function scanFirstItem() {
  expect(await screen.findByRole("heading", { name: msg("inbox.title", { owner: OWNER }) })).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: /Photo ID/ })[0]!);
  expect(await screen.findByRole("heading", { name: "Photo ID" })).toBeTruthy();
  pick("front.jpg");
  fireEvent.click(await screen.findByRole("button", { name: msg("item.confirm", { count: 1 }) }));
  // Back on the checklist, the item is done.
  expect(await screen.findByText(msg("inbox.status.ready", { count: 1 }))).toBeTruthy();
}

describe("inbox sender flow", () => {
  it("scans a required item, sends it, and shows the done page", async () => {
    const api = shortInboxApi(ITEMS, { verification: "none" });
    const create = vi.spyOn(api, "createSubmission");
    const upload = vi.spyOn(api, "uploadSubmissionFile");
    const submit = vi.spyOn(api, "submitSubmission");
    renderWithApp(<InboxPage token="demo" />, { api });

    await scanFirstItem();
    fireEvent.click(screen.getByRole("button", { name: msg("inbox.review") }));
    expect(await screen.findByRole("heading", { name: msg("send.title") })).toBeTruthy();

    // Name is required.
    fireEvent.click(screen.getByRole("button", { name: msg("send.send") }));
    expect(await screen.findByText(msg("send.errName"))).toBeTruthy();
    fireEvent.change(screen.getByLabelText(msg("send.name")), { target: { value: "Sam Chen" } });
    fireEvent.click(screen.getByRole("button", { name: msg("send.send") }));

    expect(await screen.findByRole("heading", { name: msg("done.title", { owner: OWNER }) })).toBeTruthy();
    expect(create).toHaveBeenCalledWith("demo", expect.objectContaining({ senderName: "Sam Chen" }));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[3]).toBe("id");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("verifies the sender's email with a code before sending", async () => {
    const api = shortInboxApi(ITEMS);
    const start = vi.spyOn(api, "startInboxVerification");
    renderWithApp(<InboxPage token="demo-verify" />, { api });
    await scanFirstItem();
    fireEvent.click(screen.getByRole("button", { name: msg("inbox.review") }));
    await screen.findByRole("heading", { name: msg("send.title") });

    fireEvent.change(screen.getByLabelText(msg("send.name")), { target: { value: "Sam" } });
    fireEvent.change(screen.getByLabelText(msg("send.email")), { target: { value: "sam@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: msg("send.sendCode") }));
    expect(await screen.findByText(msg("send.codeSentEmail", { email: "sam@example.com" }))).toBeTruthy();
    expect(start).toHaveBeenCalledWith("demo-verify", { email: "sam@example.com" });

    fireEvent.change(screen.getByLabelText(msg("send.code")), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: msg("send.verifyAndSend") }));
    expect(await screen.findByText(msg("send.errCodeWrong"))).toBeTruthy();

    fireEvent.change(screen.getByLabelText(msg("send.code")), { target: { value: DEMO_SECRETS.code } });
    fireEvent.click(screen.getByRole("button", { name: msg("send.verifyAndSend") }));
    expect(await screen.findByRole("heading", { name: msg("done.title", { owner: OWNER }) })).toBeTruthy();
  });

  it("offers no copy by mail where no mail is sent", async () => {
    renderWithApp(<InboxPage token="demo" />, { api: shortInboxApi(ITEMS, { verification: "none", canSendCopy: false }) });
    await scanFirstItem();
    fireEvent.click(screen.getByRole("button", { name: msg("inbox.review") }));
    const name = await screen.findByLabelText<HTMLInputElement>(msg("send.name"));
    expect(name.maxLength).toBe(LIMITS.senderName);
    expect(screen.queryByLabelText(msg("send.copy"))).toBeNull();
    expect(screen.queryByLabelText(msg("send.email"))).toBeNull();
  });

  it("says in its own language why a file isn't taken", async () => {
    const api = shortInboxApi(ITEMS, { verification: "none" });
    renderWithApp(<InboxPage token="demo" />, { api: { ...api, uploadSubmissionFile: () => Promise.reject(new PortalError("validation", "The file is larger than 25 MB.", { status: 413 })) } });
    await scanFirstItem();
    fireEvent.click(screen.getByRole("button", { name: msg("inbox.review") }));
    fireEvent.change(await screen.findByLabelText(msg("send.name")), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: msg("send.send") }));
    expect(await screen.findByText(msg("send.rejected", { file: "Photo ID.pdf", reason: msg("send.why.tooLarge") }))).toBeTruthy();
  });

  it("does not offer sending until every required item is done", async () => {
    renderWithApp(<InboxPage token="demo" />, { api: shortInboxApi(ITEMS, { verification: "none" }) });
    await screen.findByRole("heading", { name: msg("inbox.title", { owner: OWNER }) });
    expect(screen.queryByRole("button", { name: msg("inbox.review") })).toBeNull();
    expect(screen.getByText(msg("inbox.requiredLeft", { count: 1 }), { exact: false })).toBeTruthy();
    const list = screen.getByRole("list");
    expect(within(list).getAllByText(msg("inbox.status.empty"))).toHaveLength(2);
  });

  it.each([
    ["demo-expired", "closed.expired.title"],
    ["demo-full", "closed.full.title"],
    ["demo-revoked", "closed.revoked.title"],
    ["demo-missing", "closed.notFound.title"],
  ] as const)("shows a friendly closed page for %s", async (token, title) => {
    renderWithApp(<InboxPage token={token} />);
    expect(await screen.findByRole("heading", { name: msg(title) })).toBeTruthy();
  });

  it("asks for consent before scanning in the CN edition", async () => {
    renderWithApp(<InboxPage token="demo" />, { env: { edition: "cn", region: "cn" } });
    await waitFor(() => expect(screen.getByRole("button", { name: msg("consent.agree") })).toBeTruthy());
  });
});
