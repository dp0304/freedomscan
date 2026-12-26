import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

/** What a poor photo does: everything but the first difference may only be read wrongly. */
let sure = 1;
vi.mock("../src/features/compare/work.ts", async (original) => {
  const real = await original<typeof import("../src/features/compare/work.ts")>();
  return {
    ...real,
    compare: async (...job: Parameters<typeof real.compare>) => {
      const found = await real.compare(...job);
      return { ...found, changes: found.changes.map((c, i) => ({ ...c, doubt: i >= sure })) };
    },
  };
});

const lines = (figures: number[]) => ["Minutes of the garden club, held in the village hall", ...figures.map((n, i) => `${["Roses", "Tulips", "Lilies", "Asters", "Poppies"][i]} were planted by the members in row ${n} of the lower garden`)];

async function open() {
  const user = userEvent.setup();
  renderApp("/tools/compare");
  await user.upload(await screen.findByTestId("compare-file-a"), pdfFile("Old.pdf", samplePdf(lines([11, 12, 13, 14, 15]))));
  await user.upload(screen.getByTestId("compare-file-b"), pdfFile("New.pdf", samplePdf(lines([21, 22, 23, 24, 25]))));
  return user;
}
const group = () => screen.findByRole("button", { name: /places? that may only be read wrongly/ });
const doubts = () => screen.queryAllByRole("button", { name: "The same" });

describe("differences that may only be read wrongly", () => {
  it("wait folded up when there are many, and open when somebody comes to one of them", async () => {
    sure = 1;
    const user = await open();
    expect(await screen.findByText("1 difference")).toBeTruthy();
    expect((await group()).getAttribute("aria-expanded")).toBe("false");
    expect(doubts()).toHaveLength(0);
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(doubts()).toHaveLength(0);
    fireEvent.keyDown(window, { key: "ArrowDown" });
    await waitFor(() => expect(doubts()).toHaveLength(4));
    await user.click(await group());
    expect(doubts()).toHaveLength(0);
  });

  it("are taken off the list, or counted with the others, by whoever looks at the pictures", async () => {
    sure = 3;
    const user = await open();
    expect(await screen.findByText("3 differences")).toBeTruthy();
    await waitFor(() => expect(doubts()).toHaveLength(2));
    await user.click(doubts()[0]!);
    expect(doubts()).toHaveLength(1);
    expect(screen.getByText("3 differences")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Different" }));
    expect(doubts()).toHaveLength(0);
    expect(screen.getByText("4 differences")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Differences" })).getAllByRole("button")).toHaveLength(4);
  });
});
