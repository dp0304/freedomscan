import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEMO_SECRETS } from "../src/api/demoData.ts";
import { PortalError } from "../src/api/errors.ts";
import type { ShareUnlockBody } from "../src/api/types.ts";
import SharePage from "../src/share/SharePage.tsx";
import { demoApi, msg, renderWithApp } from "./helpers.tsx";

// pdf.js does not run in happy-dom; the reader is a lazy chunk, so stand in for it.
vi.mock("../src/share/Reader.tsx", () => ({
  default: ({ doc, allowDownload, watermark }: { doc: { title: string }; allowDownload: boolean; watermark?: string }) => (
    <div data-testid="reader" data-download={String(allowDownload)} data-watermark={watermark ?? ""}>
      {doc.title}
    </div>
  ),
}));

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("share viewer", () => {
  it("shows an open share with the reader and the Freedomscan footer", async () => {
    renderWithApp(<SharePage token="demo" />);
    expect(await screen.findByTestId("reader")).toBeTruthy();
    expect(screen.getByTestId("reader").dataset.download).toBe("true");
    expect(screen.getByText(msg("footer.sharedWith"))).toBeTruthy();
  });

  it("unlocks with a password after a wrong try", async () => {
    renderWithApp(<SharePage token="demo-password" />);
    expect(await screen.findByRole("heading", { name: msg("share.lock.password.title") })).toBeTruthy();
    expect(screen.queryByTestId("reader")).toBeNull();

    type(msg("share.lock.password.label"), "nope");
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.open") }));
    expect(await screen.findByText(msg("share.lock.password.wrong"))).toBeTruthy();

    type(msg("share.lock.password.label"), DEMO_SECRETS.password);
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.open") }));
    expect(await screen.findByTestId("reader")).toBeTruthy();
  });

  it("checks the extraction code format, then unlocks", async () => {
    renderWithApp(<SharePage token="demo-code" />);
    expect(await screen.findByRole("heading", { name: msg("share.lock.code.title") })).toBeTruthy();
    type(msg("share.lock.code.label"), "a1");
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.open") }));
    expect(await screen.findByText(msg("share.lock.code.invalid"))).toBeTruthy();

    type(msg("share.lock.code.label"), DEMO_SECRETS.extractionCode.toLowerCase());
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.open") }));
    expect(await screen.findByTestId("reader")).toBeTruthy();
  });

  it("opens directly when the link carries the extraction code (?pwd=)", async () => {
    window.history.replaceState(null, "", `/s/demo-code?pwd=${DEMO_SECRETS.extractionCode}`);
    renderWithApp(<SharePage token="demo-code" />);
    expect(await screen.findByTestId("reader")).toBeTruthy();
  });

  it("confirms the viewer's email with a code", async () => {
    renderWithApp(<SharePage token="demo-email" />);
    expect(await screen.findByRole("heading", { name: msg("share.lock.email.title") })).toBeTruthy();
    type(msg("share.lock.email.label"), "viewer@example.com");
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.email.send") }));
    expect(await screen.findByText(msg("share.lock.email.sent", { email: "viewer@example.com" }))).toBeTruthy();

    type(msg("share.lock.email.code"), "000000");
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.open") }));
    expect(await screen.findByText(msg("share.lock.email.wrong"))).toBeTruthy();
    type(msg("share.lock.email.code"), DEMO_SECRETS.code);
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.open") }));
    expect(await screen.findByTestId("reader")).toBeTruthy();
  });

  it("opens one lock after the other when a link has several", async () => {
    const api = demoApi();
    const open = await api.getShare("demo");
    const { documents: _documents, ...closed } = open;
    const locked = { ...closed, title: "2 documents", documentCount: 2, locked: true, lockKind: "password" as const };
    const asked: ShareUnlockBody[] = [];
    const refuse = (code: "password_required" | "verification_required", details: object) => new PortalError(code, "no", { status: 403, details });
    renderWithApp(<SharePage token="t" />, {
      api: {
        ...api,
        getShare: async () => locked,
        unlockShare: async (_token, body) => {
          asked.push(body);
          if (body.password !== "moon river") throw refuse("password_required", { lockKind: "password" });
          if (!body.email) throw refuse("verification_required", { lockKind: "email", missing: true });
          if (!body.emailCode) return { ...locked, lockKind: "email" };
          if (body.emailCode !== "123456") throw refuse("verification_required", { lockKind: "email" });
          return open;
        },
      },
    });
    // What is behind the lock is counted in the words of the page.
    expect(await screen.findByText(msg("share.lock.count", { count: 2 }))).toBeTruthy();
    type(msg("share.lock.password.label"), "moon river");
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.open") }));
    expect(await screen.findByRole("heading", { name: msg("share.lock.email.title") })).toBeTruthy();
    expect(screen.queryByText(msg("share.lock.password.wrong"))).toBeNull();
    type(msg("share.lock.email.label"), "viewer@example.com");
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.email.send") }));
    await screen.findByText(msg("share.lock.email.sent", { email: "viewer@example.com" }));
    type(msg("share.lock.email.code"), "123456");
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.open") }));
    expect(await screen.findByTestId("reader")).toBeTruthy();
    expect(asked.at(-1)).toEqual({ password: "moon river", email: "viewer@example.com", emailCode: "123456" });
  });

  it("says how long to wait after too many tries", async () => {
    const api = demoApi();
    renderWithApp(<SharePage token="demo-password" />, { api: { ...api, unlockShare: () => Promise.reject(new PortalError("rate_limited", "slow down", { status: 429, retryAfterMs: 14 * 60_000 })) } });
    type(await screen.findByLabelText(msg("share.lock.password.label")).then(() => msg("share.lock.password.label")), "x");
    fireEvent.click(screen.getByRole("button", { name: msg("share.lock.open") }));
    expect(await screen.findByText("Too many tries. Try again in 14 minutes.")).toBeTruthy();
  });

  it("shows a friendly page for expired and unknown links", async () => {
    renderWithApp(<SharePage token="demo-expired" />);
    expect(await screen.findByRole("heading", { name: msg("closed.expired.title") })).toBeTruthy();
    expect(screen.queryByTestId("reader")).toBeNull();
  });

  it("shows a friendly page for links that don't exist", async () => {
    renderWithApp(<SharePage token="demo-missing" />);
    expect(await screen.findByRole("heading", { name: msg("closed.notFound.title") })).toBeTruthy();
  });

  it("hides downloads on view-only shares", async () => {
    renderWithApp(<SharePage token="demo-viewonly" />);
    const reader = await screen.findByTestId("reader");
    expect(reader.dataset.download).toBe("false");
  });

  it("draws the owner's note over the page only in the demo: a server has written it into the file", async () => {
    const demo = renderWithApp(<SharePage token="demo-viewonly" />);
    expect((await screen.findByTestId("reader")).dataset.watermark).toContain("For Anna Lee only");
    demo.unmount();
    renderWithApp(<SharePage token="demo-viewonly" />, { env: { demo: false } });
    expect((await screen.findByTestId("reader")).dataset.watermark).toBe("");
    expect(screen.getByText(/For Anna Lee only/)).toBeTruthy();
  });

  it("lets anyone report a link", async () => {
    const api = demoApi();
    const report = vi.spyOn(api, "reportShare");
    renderWithApp(<SharePage token="demo" />, { api });
    await screen.findByTestId("reader");
    fireEvent.click(screen.getByRole("button", { name: msg("footer.report") }));
    fireEvent.click(screen.getByLabelText(msg("share.report.fraud")));
    fireEvent.click(screen.getByRole("button", { name: msg("share.report.send") }));
    expect(await screen.findByText(msg("share.report.thanks"))).toBeTruthy();
    expect(report).toHaveBeenCalledWith("demo", expect.stringContaining("fraud"));
  });

  it("asks for the extraction code in the CN edition", async () => {
    renderWithApp(<SharePage token="demo" />, { env: { edition: "cn", region: "cn" } });
    expect(await screen.findByRole("heading", { name: msg("share.lock.code.title") })).toBeTruthy();
  });
});
