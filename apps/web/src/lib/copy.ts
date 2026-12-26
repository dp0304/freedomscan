/**
 * Text to the clipboard; rejects when nothing was copied. Pages without a secure address (a NAS on http://)
 * have no `navigator.clipboard`: there the text is marked in a field nobody sees, and the browser copies what is marked.
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const before = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("aria-hidden", "true");
  field.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  // While a dialog is open, nothing outside it can be marked.
  ([...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body).append(field);
  field.focus({ preventScroll: true });
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (before instanceof HTMLElement) before.focus();
  if (!copied) throw new Error("nothing was copied");
}
