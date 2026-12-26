import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "../src/lib/copy.ts";

afterEach(() => vi.unstubAllGlobals());

describe("copying text", () => {
  it("works on pages without a secure address too", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    const button = document.body.appendChild(document.createElement("button"));
    button.focus();
    let marked: string | null = null;
    const old = vi.fn((what: string) => {
      const field = document.activeElement as HTMLTextAreaElement;
      marked = what === "copy" ? field.value.slice(field.selectionStart, field.selectionEnd) : null;
      return true;
    });
    Object.assign(document, { execCommand: old });
    await copyText("x=\\frac{1}{2}\ny");
    expect(marked).toBe("x=\\frac{1}{2}\ny");
    // Nothing stays behind, and the button can be pressed again.
    expect([document.querySelector("textarea"), document.activeElement]).toEqual([null, button]);
    old.mockReturnValue(false);
    await expect(copyText("x")).rejects.toThrow();
  });
});
