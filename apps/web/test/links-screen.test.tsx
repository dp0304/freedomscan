import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import type { DocumentDetail, Folder, InboxLink, MeResponse, ShareAccessEvent, ShareLink, Submission } from "@freedomscan/schema";
import { ToastProvider } from "@freedomscan/ui";
import { App } from "../src/app/App.tsx";
import { ServicesProvider } from "../src/app/services.tsx";
import { ShareDialog } from "../src/features/links/ShareDialog.tsx";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig, samplePdf } from "./helpers.tsx";
import { fakeServer, me, Refused, signedIn } from "./server.ts";

const open = (path: string, server: ReturnType<typeof fakeServer>) =>
  render(<App initialEntries={[path]} config={localConfig} locale="en" messages={enMessages} initialPrefs={{ onboarded: true }} initialSession={signedIn} fetchImpl={server.fetchImpl} />);

const share = (id: string, more: Partial<ShareLink> = {}): ShareLink => ({
  id,
  token: `token-${id}`,
  url: `https://portal.example.org/s/token-${id}`,
  documentIds: ["doc-1"],
  titles: ["Rental contract"],
  expiresAt: "2099-01-01T00:00:00.000Z",
  hasPassword: false,
  allowDownload: true,
  requireEmailVerification: false,
  createdAt: "2026-12-20T10:00:00.000Z",
  revokedAt: null,
  viewCount: 0,
  ...more,
});
const inboxFolder: Folder = { id: "f-inbox", libraryId: "lib-me", parentId: null, name: "Inbox", path: "/Inbox", sensitive: false, systemKey: "inbox" };
const request = (id: string, more: Partial<InboxLink> = {}): InboxLink => ({
  id,
  token: `token-${id}`,
  url: `https://portal.example.org/r/token-${id}`,
  name: "Flat on the third floor",
  ownerDisplayName: "dana",
  items: [
    { id: "a", name: "Photo ID", required: true },
    { id: "b", name: "Pay stubs", required: true },
    { id: "c", name: "Reference", required: false },
  ],
  destinationFolderId: "f-inbox",
  expiresAt: "2099-01-01T00:00:00.000Z",
  maxSubmissions: null,
  verification: "none",
  notifyOnSubmission: true,
  createdAt: "2026-12-20T10:00:00.000Z",
  revokedAt: null,
  submissionCount: 0,
  ...more,
});

afterEach(() => vi.restoreAllMocks());

describe("what somebody shares", () => {
  const seen: ShareAccessEvent[] = [
    { at: "2026-12-23T10:00:00.000Z", action: "download", verifiedEmail: "lin@example.com" },
    { at: "2026-12-23T09:00:00.000Z", action: "unlock_failed" },
  ];

  it("goes by the names of the documents, shows who opened it, and can be stopped", async () => {
    const user = userEvent.setup();
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    let stopped = false;
    const server = fakeServer({
      "GET /v1/share-links": () => [
        share("s1", { documentIds: ["doc-1", "doc-2", "doc-3"], titles: ["Rental contract", "Photo ID", "Pay stub"], hasPassword: true, watermarkText: "For the flat", viewCount: 2, revokedAt: stopped ? "2026-12-24T10:00:00.000Z" : null }),
        share("s2", { titles: ["Old invoice"], expiresAt: "2026-12-01T00:00:00.000Z" }),
        share("s3", { titles: [], revokedAt: "2026-12-21T00:00:00.000Z" }),
      ],
      "GET /v1/share-links/s1/access": seen,
      "DELETE /v1/share-links/s1": () => ((stopped = true), { ok: true }),
    });
    open("/links", server);
    const row = await screen.findByRole("button", { name: /Rental contract and 2 more/ });
    expect(document.body.textContent).not.toContain("portal.example.org");
    expect(row.closest("li")!.textContent).toMatch(/opened 2 times · With a password/);
    // Links that are over are out of the way.
    expect(screen.queryByText("Old invoice")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show ended ones (2)" }));
    expect(screen.getByText("Old invoice").closest("li")!.textContent).toContain("Expired");
    expect(screen.getByText("The documents are gone").closest("li")!.textContent).toContain("Stopped");

    await user.click(row);
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText("Downloaded · lin@example.com")).toBeTruthy();
    expect(within(dialog).getByText("Wrong password or code")).toBeTruthy();
    expect(dialog.textContent).toContain("Watermark: For the flat");
    expect(within(dialog).getByRole("link", { name: "Pay stub" }).getAttribute("href")).toBe("/d/doc-3");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Link").value).toBe("https://portal.example.org/s/token-s1");
    await user.click(within(dialog).getByRole("button", { name: "Copy link" }));
    expect(copied).toHaveBeenCalledWith("https://portal.example.org/s/token-s1");

    await user.click(within(dialog).getByRole("button", { name: "Stop sharing" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Stop sharing" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Nothing is shared right now")).toBeTruthy();
  });

  it("says why a link could not be stopped", async () => {
    const user = userEvent.setup();
    const server = fakeServer({ "GET /v1/share-links": [share("s1")], "DELETE /v1/share-links/s1": () => new Refused(500, "internal") });
    open("/links", server);
    await user.click(await screen.findByRole("button", { name: /Rental contract/ }));
    await user.click(screen.getByRole("button", { name: "Stop sharing" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Stop sharing" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/server/i);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("warns when only this computer can open the link", async () => {
    const user = userEvent.setup();
    open("/links", fakeServer({ "GET /v1/share-links": [share("s1", { url: "http://localhost:5174/s/abc" })] }));
    await user.click(await screen.findByRole("button", { name: /Rental contract/ }));
    expect(screen.getByText(/Only this computer can open this link/)).toBeTruthy();
  });
});

describe("sharing a document", () => {
  const doc = { id: "doc-1", title: "Rental contract", type: "contract", sensitivity: "normal" } as DocumentDetail;
  const dialog = (answers: Parameters<typeof fakeServer>[0], more: Partial<MeResponse> = {}) => {
    const server = fakeServer({ "GET /v1/me": { ...me, ...more, account: { ...me.account, ...more.account } }, ...answers });
    render(
      <ServicesProvider config={localConfig} locale="en" messages={enMessages} initialPrefs={{ onboarded: true }} initialSession={{ ...signedIn, session: { ...signedIn.session, account: more.account ?? me.account } }} fetchImpl={server.fetchImpl}>
        <ToastProvider label="Notifications" dismissLabel="Dismiss">
          <MemoryRouter>
            <ShareDialog doc={doc} file={null} onDownload={() => undefined} open onClose={() => undefined} />
          </MemoryRouter>
        </ToastProvider>
      </ServicesProvider>,
    );
    return server;
  };

  it("takes no password the server would refuse, and says how to pass it on", async () => {
    const user = userEvent.setup();
    const server = dialog({ "POST /v1/share-links": share("s1", { hasPassword: true }) });
    // Whom the recipient will see as the sender.
    expect(screen.getByText(/The recipient sees who shares it: dana/)).toBeTruthy();
    const password = screen.getByLabelText<HTMLInputElement>("Password (optional)");
    await user.type(password, "abc");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Create link" }).disabled).toBe(true);
    expect(screen.getByText("At least 4 characters")).toBeTruthy();
    await user.type(password, "d");
    await user.click(screen.getByRole("button", { name: "Create link" }));
    expect((await screen.findByLabelText<HTMLInputElement>("Link")).value).toBe("https://portal.example.org/s/token-s1");
    expect(screen.getByText(/Tell the person the password in some other way/)).toBeTruthy();
    expect(server.of("POST /v1/share-links")[0]!.body).toMatchObject({ documentIds: ["doc-1"], password: "abcd", expiresInDays: 7 });
  });

  it("offers only what the plan and the server can do, and says in the dialog what went wrong", async () => {
    const user = userEvent.setup();
    dialog({ "POST /v1/share-links": () => new Refused(501, "not_implemented", { feature: "pdf.font" }) }, { sendsMail: false, account: { ...me.account, plan: "free" } });
    await waitFor(() => expect(screen.queryByRole("checkbox", { name: /verify their email/ })).toBeNull());
    expect([...screen.getByLabelText<HTMLSelectElement>("Expires after").options].map((o) => o.value)).toEqual(["1", "7"]);
    await user.type(screen.getByLabelText("Watermark (optional)"), "只供租屋");
    await user.click(screen.getByRole("button", { name: "Create link" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/font/i);
  });

  it("gives away the file itself without an account, and says what a link takes", async () => {
    const user = userEvent.setup();
    const open = (sensitivity: DocumentDetail["sensitivity"], onDownload = vi.fn()) => {
      const view = render(
        <ServicesProvider config={localConfig} locale="en" messages={enMessages} initialPrefs={{ onboarded: true }}>
          <MemoryRouter>
            <ShareDialog doc={{ ...doc, sensitivity }} file={samplePdf()} onDownload={onDownload} open onClose={() => undefined} />
          </MemoryRouter>
        </ServicesProvider>,
      );
      return { onDownload, view };
    };
    const first = open("normal");
    const save = await screen.findByRole("button", { name: "Download the PDF" });
    // No other app to hand it to: that is not offered then.
    expect(screen.queryByRole("button", { name: "Send the PDF" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Redact first" })).toBeNull();
    expect(screen.getByText(/Opens in any browser.*Sign in first/)).toBeTruthy();
    await user.click(save);
    expect(first.onDownload).toHaveBeenCalledOnce();
    first.view.unmount();

    const share = vi.fn(async (_: ShareData) => undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { canShare: () => true, share }));
    open("sensitive");
    expect(await screen.findByRole("button", { name: "Redact first" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send the PDF" }));
    expect(share.mock.calls[0]![0].files!.map((f) => [f.name, f.type])).toEqual([["Rental contract.pdf", "application/pdf"]]);
    // Closing the list of apps is no failure; anything else is said.
    share.mockRejectedValueOnce(new DOMException("closed", "AbortError"));
    await user.click(screen.getByRole("button", { name: "Send the PDF" }));
    expect(screen.queryByRole("alert")).toBeNull();
    share.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
    await user.click(screen.getByRole("button", { name: "Send the PDF" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe("papers others are asked for", () => {
  const sent: Submission[] = [
    {
      id: "u1",
      inboxLinkId: "r1",
      senderName: "Lin Yi-Chun",
      senderEmail: "lin@example.com",
      verified: true,
      files: [
        { itemId: "a", fileName: "id.pdf", pages: 1, sizeBytes: 20_000, documentId: "doc-9", scanStatus: "clean" },
        { itemId: "b", fileName: "virus.pdf", pages: 0, sizeBytes: 10, scanStatus: "rejected" },
      ],
      status: "processed",
      createdAt: "2026-12-23T10:00:00.000Z",
      submittedAt: "2026-12-23T10:05:00.000Z",
    },
  ];

  it("shows who sent what, what is missing, and copies a reminder", async () => {
    const user = userEvent.setup();
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    let closed = false;
    const server = fakeServer({
      "GET /v1/inbox-links": () => [request("r1", { submissionCount: 1, revokedAt: closed ? "2026-12-24T10:00:00.000Z" : null }), request("r2", { name: "Old one", expiresAt: "2026-12-01T00:00:00.000Z" }), request("r3", { name: "Full one", maxSubmissions: 1, submissionCount: 1 })],
      "GET /v1/inbox-links/r1/submissions": sent,
      "POST /v1/inbox-links/r1/nudge": { message: "Hi Lin, the pay stubs are still missing." },
      "DELETE /v1/inbox-links/r1": () => ((closed = true), { ok: true }),
    });
    open("/links?tab=inbox", server);
    const row = await screen.findByRole("button", { name: /Flat on the third floor/ });
    expect(row.closest("li")!.textContent).toContain("received from 1 person");
    await user.click(screen.getByRole("button", { name: "Show ended ones (2)" }));
    expect(screen.getByText("Old one").closest("li")!.textContent).toContain("Expired");
    expect(screen.getByText("Full one").closest("li")!.textContent).toContain("Full");

    await user.click(row);
    const dialog = screen.getByRole("dialog");
    expect((await within(dialog).findByRole("link", { name: "Photo ID" })).getAttribute("href")).toBe("/d/doc-9");
    expect(dialog.textContent).toMatch(/Lin Yi-Chun lin@example\.com · email confirmed/);
    expect(dialog.textContent).toContain("Not sent: Pay stubs, Reference.");
    await user.click(within(dialog).getByRole("button", { name: "Copy a reminder" }));
    await waitFor(() => expect(copied).toHaveBeenCalledWith("Hi Lin, the pay stubs are still missing."));
    expect(server.of("POST /v1/inbox-links/r1/nudge")[0]!.body).toEqual({ submissionId: "u1" });

    await user.click(within(dialog).getByRole("button", { name: "Close link" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close link" }));
    expect(await screen.findByText("No request is open right now")).toBeTruthy();
  });

  it("asks for each document by itself, required or not, and gives the link to send", async () => {
    const user = userEvent.setup();
    const server = fakeServer({ "GET /v1/folders": [inboxFolder], "POST /v1/inbox-links": (c) => request("r1", { name: String((c.body as { name: string }).name) }) });
    open("/links?tab=inbox", server);
    await user.click(await screen.findByRole("button", { name: "New request link" }));
    const dialog = screen.getByRole("dialog");
    // Whoever opens it sees the name of the account.
    expect(within(dialog).getByText(/The other person sees who asks for the files: /).textContent).toContain(`${me.account.displayName}. Change name`);
    await user.type(within(dialog).getByLabelText("What is it for?"), "Flat");
    await user.type(within(dialog).getByLabelText("Document 1"), "Photo ID{Enter}");
    await user.type(within(dialog).getByLabelText("Document 2"), "Reference");
    await user.click(within(dialog).getAllByRole("checkbox", { name: "Required" })[1]!);
    // One too many, and gone again.
    await user.click(within(dialog).getByRole("button", { name: "Add another" }));
    await user.click(within(dialog).getAllByRole("button", { name: "Remove" })[2]!);
    await user.click(within(dialog).getByRole("button", { name: "Create link" }));
    expect((await screen.findByLabelText<HTMLInputElement>("Link")).value).toBe("https://portal.example.org/r/token-r1");
    const body = server.of("POST /v1/inbox-links")[0]!.body as { items: unknown; destinationFolderId: string; verification: string };
    expect(body.items).toEqual([
      { id: "item-1", name: "Photo ID", required: true },
      { id: "item-2", name: "Reference", required: false },
    ]);
    expect(body.destinationFolderId).toBe("f-inbox");
    expect(body.verification).toBe("none");
  });

  it("does not offer to check e-mail addresses where no mail is sent", async () => {
    const user = userEvent.setup();
    open("/links?tab=inbox", fakeServer({ "GET /v1/me": { ...me, sendsMail: false }, "GET /v1/folders": [inboxFolder] }));
    await user.click(await screen.findByRole("button", { name: "New request link" }));
    expect(screen.queryByRole("checkbox", { name: /verify their email/ })).toBeNull();
  });
});
