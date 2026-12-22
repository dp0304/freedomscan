import { useEffect, useRef, useState } from "react";
import type { DocumentSummary } from "@freedomscan/schema";
import { Icon, type IconName } from "@freedomscan/ui";
import { useServices } from "../app/services.tsx";

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

export function docTypeIcon(type: DocumentSummary["type"]): IconName {
  switch (type) {
    case "receipt":
    case "invoice":
    case "bill":
    case "pay_stub":
      return "receipt";
    case "bank_statement":
    case "tax_form":
      return "table";
    case "id_card":
    case "drivers_license":
    case "insurance_card":
    case "business_card":
      return "idCard";
    case "passport":
      return "passport";
    case "id_photo":
      return "portrait";
    case "exam_paper":
    case "mistake":
      return "eraser";
    case "notes":
      return "book";
    case "contract":
    case "lease":
    case "form":
      return "pen";
    case "insurance_policy":
    case "warranty":
    case "certificate":
      return "shield";
    case "medical_record":
      return "help";
    default:
      return "document";
  }
}

async function loadThumb(doc: DocumentSummary, getBytes: () => Promise<Uint8Array>, local: ReturnType<typeof useServices>["local"]): Promise<string | null> {
  const key = `${doc.id}@${doc.versionNumber}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let p = pending.get(key);
  if (!p) {
    p = (async () => {
      try {
        const stored = await local?.thumbnail(doc.id, doc.versionNumber);
        let blob: Blob | null = stored ? new Blob([stored as BlobPart], { type: "image/jpeg" }) : null;
        if (!blob) {
          const { renderThumbnail } = await import("../lib/pdfjs.ts");
          blob = await renderThumbnail(await getBytes());
          if (blob && local) await local.saveThumbnail(doc.id, doc.versionNumber, new Uint8Array(await blob.arrayBuffer()));
        }
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        cache.set(key, url);
        return url;
      } catch {
        return null;
      } finally {
        pending.delete(key);
      }
    })();
    pending.set(key, p);
  }
  return p;
}

/**
 * First-page thumbnail, rendered lazily when it scrolls into view (pdf.js loads on demand) and
 * cached per version. Paper stays white in dark mode (§12.2). Decorative: titles are next to it.
 */
export function DocThumb({ doc, size = "card" }: { doc: DocumentSummary; size?: "card" | "row" }) {
  const { data, local } = useServices();
  const ref = useRef<HTMLSpanElement>(null);
  const key = `${doc.id}@${doc.versionNumber}`;
  const [url, setUrl] = useState<string | null>(() => cache.get(key) ?? null);

  useEffect(() => {
    if (cache.has(key)) {
      setUrl(cache.get(key)!);
      return;
    }
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let cancelled = false;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      void loadThumb(doc, () => data.getDocumentFile(doc.id), local).then((u) => {
        if (!cancelled && u) setUrl(u);
      });
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [key, doc, data, local]);

  return (
    <span ref={ref} className={`doc-thumb doc-thumb--${size}`} aria-hidden="true">
      {url ? <img src={url} alt="" draggable={false} /> : <Icon name={docTypeIcon(doc.type)} size={size === "card" ? 32 : 20} />}
    </span>
  );
}
