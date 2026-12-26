/** Saves bytes as a file through the browser's normal download flow. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function downloadBytes(bytes: Uint8Array, fileName: string, mimeType = "application/pdf"): void {
  downloadBlob(new Blob([bytes as BlobPart], { type: mimeType }), fileName);
}

/** Follows a link that a server answers with a file to save: the browser shows how far it is, and the page stays. */
export function openDownload(url: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
}

/** Opens bytes in a new tab (print / preview). Returns false when a popup blocker stopped it. */
export function openBytes(bytes: Uint8Array, mimeType = "application/pdf"): boolean {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeType }));
  const win = window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return Boolean(win);
}

/** "Lease 12 Oak St" → "Lease 12 Oak St.pdf" without characters file systems reject. */
export function safeFileName(name: string, ext = "pdf"): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, " ").trim().slice(0, 120) || "document";
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}

export function baseName(fileName: string): string {
  return fileName.replace(/\.[a-z0-9]{1,5}$/i, "");
}
