import { useRef, useState, type ReactNode } from "react";
import { Button } from "@freedomscan/ui";
import { useI18n } from "../i18n/index.tsx";
import { useTouchDevice } from "../lib/useMediaQuery.ts";
import { Scene, type SceneArt } from "./Art.tsx";

interface DropZoneProps {
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  label: string;
  hint?: string | undefined;
  /** What becomes of the files; its tint is the `data-hue` around the zone. */
  scene?: SceneArt | undefined;
  /** Other ways to the same thing, beside the button. */
  children?: ReactNode;
}

/** The first step of a page that starts with files: drop them or choose them. Marks drops as handled so the upload overlay of the whole window ignores them. */
export function DropZone({ accept, multiple = false, onFiles, label, hint, scene, children }: DropZoneProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  // Nothing can be dropped with a finger.
  const pick = !/pdf/.test(accept) ? (multiple ? "tools.common.pickPhotos" : "tools.common.pickPhoto") : /image/.test(accept) ? "tools.common.pickAny" : multiple ? "tools.common.pickPdfs" : "tools.common.pickPdf";
  const title = useTouchDevice() ? t(pick) : label;
  return (
    <div
      className={`dropzone dropzone--tool${over ? " dropzone--over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        (e.nativeEvent as DragEvent & { fsHandled?: boolean }).fsHandled = true;
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onFiles(multiple ? files : files.slice(0, 1));
      }}
    >
      <div className="dropzone__text">
        <p className="dropzone__title">{title}</p>
        {hint ? <p className="dropzone__hint">{hint}</p> : null}
        <div className="dropzone__actions">
          <Button variant="primary" icon="upload" onClick={() => ref.current?.click()}>
            {t("upload.choose")}
          </Button>
          {children}
        </div>
      </div>
      {scene ? <Scene name={scene} className="dropzone__scene" /> : null}
      <input
        ref={ref}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        aria-label={label}
        data-testid="tool-file-input"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </div>
  );
}
