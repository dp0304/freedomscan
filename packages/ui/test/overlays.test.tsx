import { describe, expect, it, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import {
  ConsentDialog,
  Dialog,
  MenuButton,
  PlanCard,
  PlanGrid,
  PLAN_GRID_HEADER,
  SegmentedControl,
  StorageOptionCard,
  Switch,
  ToastProvider,
  useToast,
} from "../src/index.ts";

describe("Dialog", () => {
  function Harness({ dismissible = true }: { dismissible?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <Dialog open={open} onClose={() => setOpen(false)} title="Move 3 documents" dismissible={dismissible} footer={<button onClick={() => setOpen(false)}>Done</button>}>
          <input aria-label="Folder" />
        </Dialog>
      </>
    );
  }

  it("opens as a labelled modal and focuses the first field", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = screen.getByRole("dialog", { name: "Move 3 documents" });
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Folder" }));
  });

  it("closes on Escape and returns focus to the opener", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    await userEvent.click(opener);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Folder" }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Folder" })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("ignores Escape when not dismissible", async () => {
    render(<Harness dismissible={false} />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Folder" }), { key: "Escape" });
    expect(screen.getByRole("textbox", { name: "Folder" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });
});

describe("ConsentDialog", () => {
  it("gives Agree and Disagree equal prominence", async () => {
    const onAgree = vi.fn();
    const onDisagree = vi.fn();
    render(
      <ConsentDialog open title="Personal information protection" onAgree={onAgree} onDisagree={onDisagree} links={[{ label: "Privacy policy", href: "/privacy" }]}>
        <p>Before you agree we collect nothing and ask for no permissions.</p>
      </ConsentDialog>,
    );
    const agree = screen.getByRole("button", { name: "Agree" });
    const disagree = screen.getByRole("button", { name: "Disagree" });
    expect(agree.className).toBe(disagree.className);
    expect(screen.getByRole("link", { name: "Privacy policy" })).toBeTruthy();
    await userEvent.click(disagree);
    expect(onDisagree).toHaveBeenCalled();
    await userEvent.click(agree);
    expect(onAgree).toHaveBeenCalled();
  });
});

describe("Toast", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function Trigger({ onUndo }: { onUndo: () => void }) {
    const toast = useToast();
    return (
      <button onClick={() => toast.show({ message: "Moved to Trash", action: { label: "Undo", onClick: onUndo } })}>
        Delete
      </button>
    );
  }

  it("disappears after 4 seconds", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger onUndo={() => undefined} />
      </ToastProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(screen.getByText("Moved to Trash")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(3900);
    });
    expect(screen.getByText("Moved to Trash")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByText("Moved to Trash")).toBeNull();
  });

  it("offers Undo for destructive actions", () => {
    const onUndo = vi.fn();
    render(
      <ToastProvider>
        <Trigger onUndo={onUndo} />
      </ToastProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Moved to Trash")).toBeNull();
  });

  it("lives in a labelled region with a polite status", () => {
    render(
      <ToastProvider label="Notifications">
        <Trigger onUndo={() => undefined} />
      </ToastProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(screen.getByRole("region", { name: "Notifications" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Moved to Trash");
  });
});

describe("PlanCard", () => {
  it("never preselects a period and always links to cancellation", async () => {
    const monthly = vi.fn();
    const yearly = vi.fn();
    render(
      <PlanGrid>
        <PlanCard name="Free" price="$0" features={["5 GB cloud", "50 AI pages / month", "100 MCP calls / day"]} current />
        <PlanCard
          name="Plus"
          price="$24.99 / year"
          priceNote="or $2.99 / month"
          features={["100 GB cloud", "300 AI pages / month", "Unlimited MCP"]}
          choices={[
            { label: "Pay monthly", onClick: monthly },
            { label: "Pay yearly", onClick: yearly },
          ]}
          cancelHref="https://example.com/cancel"
        />
      </PlanGrid>,
    );
    expect(screen.getByText(PLAN_GRID_HEADER)).toBeTruthy();
    const m = screen.getByRole("button", { name: "Pay monthly" });
    const y = screen.getByRole("button", { name: "Pay yearly" });
    expect(m.className).toBe(y.className);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByRole("link", { name: "How to cancel" }).getAttribute("href")).toBe("https://example.com/cancel");
    // The current plan has no purchase button.
    expect(screen.getByText("Current plan")).toBeTruthy();
    await userEvent.click(y);
    expect(yearly).toHaveBeenCalled();
    // No countdowns or "save x%" copy.
    expect(document.body.textContent).not.toMatch(/\bsave\b|%|\bleft\b|hurry|limited time|countdown/i);
  });
});

describe("StorageOptionCard", () => {
  function Harness() {
    const [value, setValue] = useState<string | null>(null);
    return (
      <div role="radiogroup" aria-label="Where should documents live?">
        <StorageOptionCard groupName="storage" value="device" name="This device" visibility="Only you" web="no" remoteAi="no" goodFor="Trying it out" selected={value === "device"} onSelect={setValue} />
        <StorageOptionCard groupName="storage" value="google_drive" name="Google Drive" visibility="You and Google" web="yes" remoteAi="needs_remote_access" selected={value === "google_drive"} onSelect={setValue} />
      </div>
    );
  }

  it("starts with nothing selected and shows ✓/✕ with words", async () => {
    render(<Harness />);
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(radios.every((r) => !r.checked)).toBe(true);
    expect(screen.getAllByText("No").length).toBe(2);
    expect(screen.getByText("After you turn on remote access")).toBeTruthy();
    await userEvent.click(screen.getByText("Google Drive"));
    expect((screen.getByRole("radio", { name: /Google Drive/ }) as HTMLInputElement).checked).toBe(true);
  });
});

describe("SegmentedControl", () => {
  it("moves selection with arrow keys", async () => {
    function Harness() {
      const [v, setV] = useState<"original" | "blank">("original");
      return (
        <SegmentedControl
          label="Preview"
          value={v}
          onChange={setV}
          options={[
            { value: "original", label: "Original" },
            { value: "blank", label: "Blank" },
          ]}
        />
      );
    }
    render(<Harness />);
    const original = screen.getByRole("radio", { name: "Original" });
    expect(original.getAttribute("aria-checked")).toBe("true");
    original.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "Blank" }).getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Blank" }));
  });
});

describe("MenuButton", () => {
  it("opens, navigates with arrows, selects and restores focus", async () => {
    const onRename = vi.fn();
    const onDelete = vi.fn();
    render(
      <MenuButton
        label="More actions"
        items={[
          { id: "rename", label: "Rename", onSelect: onRename },
          { id: "delete", label: "Move to Trash", danger: true, onSelect: onDelete },
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: "More actions" });
    await userEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Rename" }));
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Move to Trash" }));
    await userEvent.keyboard("{Enter}");
    expect(onDelete).toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes on Escape", async () => {
    render(<MenuButton label="More" items={[{ id: "a", label: "A", onSelect: () => undefined }]} />);
    const trigger = screen.getByRole("button", { name: "More" });
    await userEvent.click(trigger);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe("Switch", () => {
  it("is a labelled switch whose state is also written as text", async () => {
    function Harness() {
      const [on, setOn] = useState(false);
      return <Switch checked={on} onChange={setOn} label="Remote access" description="For the web app and remote AI" />;
    }
    render(<Harness />);
    const sw = screen.getByRole("switch", { name: "Remote access" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(sw.textContent).toContain("Off");
    await userEvent.click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw.textContent).toContain("On");
  });
});
