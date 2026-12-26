/** Copies of a card at its real size. What was made says what the settings said then. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { jpegHead } from "./canvas.ts";
import { renderApp } from "./helpers.tsx";

/** What the scan engine was asked to make, the last one at the end. */
const made: { paper: string; watermark: string; rotation: number[] }[] = [];

vi.mock("../src/lib/scan/client.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/scan/client.ts")>()),
  scan: async (op: string, job: { source?: File; items?: { rotation: number }[]; paper: string; watermark: string; encode?: boolean }) => {
    if (op === "docLoad") {
      if (job.source?.name === "broken.jpg") throw new Error("unreadable");
      return { preview: { width: 2, height: 2, data: new Uint8ClampedArray(16) }, width: 1012, height: 638, found: true, mrz: null, dataPage: false, side: null, sideScore: 0, paperTint: 0, sheet: {}, needsCorners: false, blurry: false, timings: {} };
    }
    if (job.encode) made.push({ paper: job.paper, watermark: job.watermark, rotation: job.items!.map((i) => i.rotation) });
    return { dpi: 300, page: { width: 2480, height: 3508 }, images: job.encode ? null : [], pages: job.encode ? [{ bytes: jpegHead(2480, 3508), width: 2480, height: 3508 }] : null, placements: [], warnings: [], timings: {} };
  },
}));

beforeEach(() => void (made.length = 0));

const photo = (name: string) => new File(["x"], name, { type: "image/jpeg" });
async function open(...names: string[]) {
  const user = userEvent.setup();
  renderApp("/tools/id-card");
  fireEvent.change(await screen.findByTestId("tool-file-input"), { target: { files: names.map(photo) } });
  return user;
}
const result = () => screen.queryByRole("region", { name: "Result" });
const make = () => screen.findByRole("button", { name: "Make copies" });

describe("copies of a card", () => {
  it("are taken back as soon as anything they were made from changes", async () => {
    const user = await open("card.jpg");
    const changes: [string, () => Promise<void>][] = [
      ["the watermark", () => user.type(screen.getByLabelText("Watermark"), "For the bank only")],
      ["the paper", () => user.click(screen.getByRole("radio", { name: "A4" }).getAttribute("aria-checked") === "true" ? screen.getByRole("radio", { name: "Letter" }) : screen.getByRole("radio", { name: "A4" }))],
      ["the look", () => user.click(screen.getByRole("radio", { name: "Photocopy" }))],
      ["the photo turned", () => user.click(screen.getByRole("button", { name: "Rotate" }))],
    ];
    for (const [what, change] of changes) {
      await waitFor(async () => expect((await make()).hasAttribute("disabled")).toBe(false));
      await user.click(await make());
      await waitFor(() => expect(result(), what).toBeTruthy());
      // Only one of the two is there: what was made, or the button that makes it.
      expect(screen.queryByRole("button", { name: "Make copies" })).toBeNull();
      await change();
      expect(result(), what).toBeNull();
    }
    await user.click(await make());
    await waitFor(() => expect(made).toHaveLength(5));
    expect(made[0]).toMatchObject({ watermark: "", rotation: [0] });
    expect(made.at(-1)).toMatchObject({ watermark: "For the bank only", rotation: [90] });
  });
});
