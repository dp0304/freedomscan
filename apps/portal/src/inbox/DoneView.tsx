import { useEffect, useMemo, type Ref } from "react";
import type { UploadFile } from "../api/types.ts";
import { useApp } from "../context.ts";
import { ArtIcon, Stage } from "../ui/Art.tsx";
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
    <section className="message" aria-labelledby="done-title">
      <Stage scene="delivered" hue="emerald" />
      <h1 id="done-title" className="title" tabIndex={-1} ref={headingRef}>
        {t("done.title", { owner })}
      </h1>
      <p className="lead">{t("done.body", { owner, count: itemCount })}</p>
      {copyTo ? <p className="lead">{t("done.copy", { email: copyTo })}</p> : null}
      <p className="muted">{t("done.close")}</p>

      {links.some((l) => l.url) ? (
        <div className="group">
          <h2 className="group-title">{t("done.saveCopy")}</h2>
          <ul className="rows">
            {links.map((l) =>
              l.url ? (
                <li key={l.name + l.url}>
                  <a className="row is-small" href={l.url} download={l.name} aria-label={t("done.download", { name: l.name })}>
                    <ArtIcon name="pdf" size={32} />
                    <span className="row-body">
                      <span className="row-title">{l.name}</span>
                    </span>
                    <Icon name="download" size={20} className="row-action" />
                  </a>
                </li>
              ) : null,
            )}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
