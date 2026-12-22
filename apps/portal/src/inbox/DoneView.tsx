import { useEffect, useMemo, type Ref } from "react";
import type { UploadFile } from "../api/types.ts";
import { useApp } from "../context.ts";
import { Icon } from "../ui/icons.tsx";

export interface DoneViewProps {
  owner: string;
  itemCount: number;
  copyTo: string | null;
  /** The sender's own files, kept on the phone for "save a copy" (§8.12 step 5). */
  files: UploadFile[];
  headingRef?: Ref<HTMLHeadingElement>;
}

export function DoneView({ owner, itemCount, copyTo, files, headingRef }: DoneViewProps) {
  const { t } = useApp().i18n;
  const links = useMemo(
    () => files.map((f) => ({ name: f.fileName, url: typeof URL.createObjectURL === "function" ? URL.createObjectURL(f.blob) : "" })),
    [files],
  );
  useEffect(
    () => () => {
      for (const l of links) if (l.url) URL.revokeObjectURL(l.url);
    },
    [links],
  );

  return (
    <section className="done" aria-labelledby="done-title">
      <Icon name="check_circle" size={56} className="done-icon" />
      <h1 id="done-title" className="title" tabIndex={-1} ref={headingRef}>
        {t("done.title", { owner })}
      </h1>
      <p className="lead">{t("done.body", { owner, count: itemCount })}</p>
      {copyTo ? <p className="lead">{t("done.copy", { email: copyTo })}</p> : null}

      {links.some((l) => l.url) ? (
        <div className="card">
          <h2 className="card-title">{t("done.saveCopy")}</h2>
          <ul className="plain-list">
            {links.map((l) =>
              l.url ? (
                <li key={l.name + l.url}>
                  <a className="download-link" href={l.url} download={l.name}>
                    <Icon name="download" size={20} />
                    <span>{t("done.download", { name: l.name })}</span>
                  </a>
                </li>
              ) : null,
            )}
          </ul>
        </div>
      ) : null}
      <p className="muted">{t("done.close")}</p>
    </section>
  );
}
