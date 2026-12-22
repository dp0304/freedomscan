import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import {
  AiAnswerCard,
  AiChangeConfirm,
  Badge,
  Banner,
  Button,
  DocumentCard,
  EmptyState,
  FieldRow,
  FilterChip,
  Icon,
  ListRow,
  ProgressBar,
  SyncStatus,
} from "../src/index.ts";

describe("Button", () => {
  it("renders variants and forwards clicks", async () => {
    const onClick = vi.fn();
    render(
      <Button variant="secondary" onClick={onClick}>
        Save
      </Button>,
    );
    const btn = screen.getByRole("button", { name: "Save" });
    expect(btn.className).toContain("fs-btn--secondary");
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps its label (and width) while loading and ignores clicks", async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Export
      </Button>,
    );
    const btn = screen.getByRole("button", { name: "Export" });
    expect(btn.getAttribute("aria-busy")).toBe("true");
    // The label stays in the DOM so the button keeps its width; the spinner overlays it.
    expect(btn.querySelector(".fs-btn__label")?.textContent).toBe("Export");
    expect(btn.querySelector(".fs-spinner")).not.toBeNull();
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("is disabled natively", async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Delete
      </Button>,
    );
    const btn = screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("FilterChip", () => {
  function Harness() {
    const [on, setOn] = useState(false);
    return (
      <FilterChip selected={on} onChange={setOn} count={3}>
        Receipts
      </FilterChip>
    );
  }

  it("toggles aria-pressed and shows a check when selected (not color only)", async () => {
    render(<Harness />);
    const chip = screen.getByRole("button", { name: /Receipts/ });
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(chip.querySelector('[data-icon="check"]')).toBeNull();
    await userEvent.click(chip);
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(chip.querySelector('[data-icon="check"]')).not.toBeNull();
    expect(chip.className).toContain("fs-chip--selected");
  });

  it("can render an applied filter with a remove button", async () => {
    const onRemove = vi.fn();
    render(
      <FilterChip selected onRemove={onRemove} removeLabel="Remove filter">
        amount &gt; 100
      </FilterChip>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Remove filter/ }));
    expect(onRemove).toHaveBeenCalled();
  });
});

describe("FieldRow", () => {
  it("marks medium confidence with a yellow 'Please confirm' badge", () => {
    render(<FieldRow label="Tax" value="6.10 USD" confidence={0.71} />);
    expect(screen.getByText("Please confirm")).toBeTruthy();
    expect(screen.getByText("Please confirm").closest(".fs-badge")?.className).toContain("fs-badge--warning");
  });

  it("shows no confidence badge for high confidence and asks for low", () => {
    const { rerender } = render(<FieldRow label="Vendor" value="Costco" confidence={0.98} />);
    expect(screen.queryByText("Please confirm")).toBeNull();
    rerender(<FieldRow label="Vendor" value="Costco" confidence={0.3} />);
    expect(screen.getByText(/Not sure/)).toBeTruthy();
  });

  it("highlights the source when clicked", async () => {
    const onSelect = vi.fn();
    render(<FieldRow label="Total" value="83.20" confidence={0.96} onSelect={onSelect} active />);
    const main = screen.getByRole("button", { name: /Total/ });
    expect(main.getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(main);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("masks sensitive values until revealed", async () => {
    function Harness() {
      const [revealed, setRevealed] = useState(false);
      return <FieldRow label="Passport number" value="X12345678" masked={{ masked: "•••• 5678", revealed, onToggle: () => setRevealed((r) => !r) }} />;
    }
    render(<Harness />);
    expect(screen.getByText("•••• 5678")).toBeTruthy();
    expect(screen.queryByText("X12345678")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show: Passport number" }));
    expect(screen.getByText("X12345678")).toBeTruthy();
  });

  it("offers a confirm action for uncertain values", async () => {
    const onConfirm = vi.fn();
    render(<FieldRow label="Tax" value="6.10" confidence={0.6} onConfirm={onConfirm} />);
    await userEvent.click(screen.getByRole("button", { name: "Looks right" }));
    expect(onConfirm).toHaveBeenCalled();
  });
});

describe("Banner", () => {
  it("uses role=alert for errors and status for others", () => {
    const { rerender } = render(<Banner tone="error">Google Drive sign-in expired.</Banner>);
    expect(screen.getByRole("alert").textContent).toContain("Google Drive sign-in expired.");
    rerender(<Banner tone="success">Saved</Banner>);
    expect(screen.getByRole("status").textContent).toContain("Saved");
  });

  it("renders an inline action and a dismiss button", async () => {
    const onAction = vi.fn();
    const onDismiss = vi.fn();
    render(
      <Banner tone="warning" title="3 documents are not synced" action={{ label: "Sign in again", onClick: onAction }} onDismiss={onDismiss}>
        Google Drive sign-in expired.
      </Banner>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Sign in again" }));
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onAction).toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalled();
  });
});

describe("SyncStatus", () => {
  it("always pairs the icon with text", () => {
    const states = ["synced", "syncing", "offline", "failed", "conflict", "local"] as const;
    for (const s of states) {
      const { container, unmount } = render(<SyncStatus state={s} detail="just now" />);
      const el = container.querySelector(".fs-sync");
      expect(el?.getAttribute("data-state")).toBe(s);
      expect(el?.querySelector("svg")).not.toBeNull();
      expect(el?.textContent?.length).toBeGreaterThan(3);
      unmount();
    }
  });

  it("accepts translated labels", () => {
    render(<SyncStatus state="synced" labels={{ synced: "已同步" }} detail="剛剛" />);
    expect(screen.getByText(/已同步/)).toBeTruthy();
  });
});

describe("ProgressBar", () => {
  it("exposes value and page count to assistive tech", () => {
    render(<ProgressBar label="Compressing" value={3} max={12} valueText="3 of 12 pages" />);
    const bar = screen.getByRole("progressbar", { name: "Compressing" });
    expect(bar.getAttribute("aria-valuenow")).toBe("3");
    expect(bar.getAttribute("aria-valuemax")).toBe("12");
    expect(bar.getAttribute("aria-valuetext")).toBe("3 of 12 pages");
    expect(screen.getByText("3 of 12 pages")).toBeTruthy();
  });

  it("is indeterminate without a value", () => {
    render(<ProgressBar label="Preparing" />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
  });
});

describe("DocumentCard and ListRow", () => {
  it("shows a selection checkbox only in selection mode", async () => {
    const onSel = vi.fn();
    const { rerender } = render(<DocumentCard title="2026-03-14 Receipt Costco 83.20" meta="Finance › Receipts" href="/d/1" />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    rerender(<DocumentCard title="2026-03-14 Receipt Costco 83.20" href="/d/1" selectable onSelectedChange={onSel} badges={<Badge tone="warning">Please confirm</Badge>} />);
    const box = screen.getByRole("checkbox", { name: "Select 2026-03-14 Receipt Costco 83.20" });
    await userEvent.click(box);
    expect(onSel).toHaveBeenCalledWith(true);
    expect(screen.getByText("Please confirm")).toBeTruthy();
  });

  it("uses the app's router link when given", () => {
    render(
      <ListRow
        title="Lease 12 Oak St"
        meta="Home"
        renderLink={({ className, children }) => (
          <a className={className} href="/documents/lease" data-router="yes">
            {children}
          </a>
        )}
      />,
    );
    const link = screen.getByRole("link", { name: "Lease 12 Oak St" });
    expect(link.getAttribute("data-router")).toBe("yes");
  });
});

describe("EmptyState", () => {
  it("renders title, one line and actions", async () => {
    const onScan = vi.fn();
    render(<EmptyState title="No documents yet." description="Scan your first page to try it." action={{ label: "Upload", onClick: onScan }} />);
    expect(screen.getByRole("heading", { name: "No documents yet." })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Upload" }));
    expect(onScan).toHaveBeenCalled();
  });
});

describe("AiAnswerCard", () => {
  const answer = {
    text: "Your lease ends on 2026-12-31.\n\nThe notice period is 60 days.",
    citations: [{ documentId: "lease", title: "Lease 12 Oak St", page: 3 }],
    notFound: false,
    pagesUsed: 2,
    provider: "Claude",
  };

  it("shows citations, the AI disclaimer and pages used", async () => {
    const onCitation = vi.fn();
    render(<AiAnswerCard answer={answer} onCitation={onCitation} />);
    expect(screen.getByText("AI-generated, may be wrong")).toBeTruthy();
    expect(screen.getByText("Used 2 pages")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Lease 12 Oak St · p. 3/ }));
    expect(onCitation).toHaveBeenCalledWith(answer.citations[0]);
  });

  it("says plainly when nothing was found", () => {
    render(<AiAnswerCard answer={{ text: "", citations: [], notFound: true, pagesUsed: 1 }} />);
    expect(screen.getByText(/couldn't find/)).toBeTruthy();
  });
});

describe("AiChangeConfirm", () => {
  it("shows before/after and calls allow/deny", async () => {
    const onAllow = vi.fn();
    const onDeny = vi.fn();
    render(
      <AiChangeConfirm
        title="Claude wants to add 1 document to Tax/2026"
        diff={[
          { label: "Title", before: null, after: "W-2 redacted" },
          { label: "Folder", before: "Inbox", after: "Tax/2026" },
        ]}
        onAllow={onAllow}
        onDeny={onDeny}
      />,
    );
    const table = screen.getByRole("table");
    expect(within(table).getByText("W-2 redacted")).toBeTruthy();
    expect(within(table).getByText("Inbox")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Deny" }));
    await userEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(onDeny).toHaveBeenCalledTimes(1);
    expect(onAllow).toHaveBeenCalledTimes(1);
  });
});

describe("Icon", () => {
  it("is decorative unless titled", () => {
    const { container, rerender } = render(<Icon name="search" />);
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    rerender(<Icon name="search" title="Search" />);
    expect(screen.getByRole("img", { name: "Search" })).toBeTruthy();
  });
});

describe("fireEvent smoke", () => {
  it("chip responds to keyboard activation via click event", () => {
    const onChange = vi.fn();
    render(
      <FilterChip selected={false} onChange={onChange}>
        Tax
      </FilterChip>,
    );
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Tax" }));
    });
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
