/** The files somebody chose, as what they are: small pictures of the photos, a sheet with its name for a PDF. */
import { useEffect, useRef, useState } from "react";
import { Icon } from "@freedomscan/ui";
import { useI18n } from "../i18n/index.tsx";
import { isPdfFile } from "../lib/codec.ts";

/** Photos are decoded one after the other: forty at once are two gigabytes. */
let queue: Promise<unknown> = Promise.resolve();

function draw(file: File, canvas: HTMLCanvasElement, wanted: () => boolean): Promise<boolean> {
  const job = queue.then(async () => {
    if (!wanted() || typeof createImageBitmap !== "function") return false;
    const bitmap = await createImageBitmap(file, { resizeWidth: 220, resizeQuality: "medium", imageOrientation: "from-image" });
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    bitmap.close();
    return true;
  });
  // A photo this browser cannot open (HEIC outside of Safari) keeps its icon.
  return (queue = job.catch(() => false)) as Promise<boolean>;
}

function Tile({ file, onRemove }: { file: File; onRemove?: (() => void) | undefined }) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const pdf = isPdfFile(file);
  useEffect(() => {
    if (pdf) return;
    let here = true;
    void draw(file, canvas.current!, () => here).then((ok) => here && setDrawn(ok));
    return () => {
      here = false;
    };
  }, [file, pdf]);
  return (
    <li className="file-tile">
      <span className="file-tile__well">
        {pdf ? null : <canvas ref={canvas} className="file-tile__photo" hidden={!drawn} />}
        {drawn ? null : (
          <span className="file-tile__sheet">
            <Icon name={pdf ? "document" : "image"} size={22} />
            {pdf ? "PDF" : null}
          </span>
        )}
      </span>
      <span className="file-tile__name" title={file.name}>
        {file.name}
      </span>
      {onRemove ? (
        <button type="button" className="file-tile__remove" onClick={onRemove} aria-label={`${t("act.remove")}: ${file.name}`}>
          <Icon name="close" size={12} strokeWidth={2.4} />
        </button>
      ) : null}
    </li>
  );
}

const keys = new WeakMap<File, number>();
let next = 0;
/** The same photo can be there twice, and names repeat: the file itself is the key, so that taking one away leaves the others drawn. */
const keyOf = (file: File) => keys.get(file) ?? (keys.set(file, ++next), next);

export function FileTiles({ files, label, onRemove }: { files: readonly File[]; label: string; onRemove?: ((index: number) => void) | undefined }) {
  return (
    <ul className="file-tiles" aria-label={label}>
      {files.map((file, i) => (
        <Tile key={`${keyOf(file)}-${files.indexOf(file) === i ? 0 : i}`} file={file} onRemove={onRemove ? () => onRemove(i) : undefined} />
      ))}
    </ul>
  );
}
