import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import type { AppNotification, DocumentSummary, NotificationKind } from "@freedomscan/schema";
import { Button, cx, Dialog, EmptyState, ListRow, type IconName } from "@freedomscan/ui";
import type { HueName } from "@freedomscan/ui/tokens";
import { paths } from "../../app/paths.ts";
import { useAccount } from "../../app/services.tsx";
import { ArtIcon } from "../../components/Art.tsx";
import { dayLabel } from "../../components/docFacts.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { daysBetween, useI18n } from "../../i18n/index.tsx";
import { watchNear } from "../../lib/near.ts";
import type { News } from "./news.ts";
import "./news.css";

/** Long enough to read a line. */
const GLANCE_MS = 800;
/** With more than these below the edge nobody has to scroll through all of them. */
const MANY = 8;

/** `alarm`: something is wrong, or somebody should act. */
const FACE: Partial<Record<NotificationKind, { icon: IconName; hue: HueName; alarm?: "warning" | "danger" }>> = {
  reminder_due: { icon: "clock", hue: "amber" },
  mistake_review: { icon: "book", hue: "amber" },
  inbox_submission: { icon: "inbox", hue: "emerald" },
  inbox_missing_items: { icon: "inbox", hue: "amber" },
  ai_write_request: { icon: "sparkle", hue: "violet" },
  ai_connected: { icon: "sparkle", hue: "violet" },
  ai_quota_almost_used: { icon: "sparkle", hue: "violet" },
  ai_anomaly: { icon: "warning", hue: "ink", alarm: "danger" },
  family_new_document: { icon: "users", hue: "sky" },
  emergency_access_requested: { icon: "key", hue: "ink", alarm: "danger" },
  emergency_access_granted: { icon: "key", hue: "sky" },
  auto_renew_notice: { icon: "star", hue: "amber" },
  storage_almost_full: { icon: "cloud", hue: "ink", alarm: "warning" },
  mail_failed: { icon: "mail", hue: "ink", alarm: "warning" },
};

/** What has happened, the newest first. What is in sight for a moment has been seen; its mark stays until the panel closes. */
export default function NewsPanel({ news, open, onClose }: { news: News; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const api = useAccount()?.api;
  const { unread, saw } = news;
  /** What is known already stands there at once, the rest comes. */
  const [atFirst] = useState(unread);
  const [all, setAll] = useState<readonly AppNotification[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [round, setRound] = useState(0);
  const [allRead, setAllRead] = useState(false);

  useEffect(() => {
    let gone = false;
    setError(null);
    api?.call("GET /v1/notifications", { query: {} }).then((list) => gone || setAll(list), (e: unknown) => gone || setError(e));
    return () => void (gone = true);
  }, [api, round]);

  const list = useMemo(() => {
    const known = all ?? atFirst;
    const later = unread.filter((n) => !known.some((k) => k.id === n.id));
    return [...later, ...known];
  }, [all, atFirst, unread]);

  /** Papers show themselves instead of a sign. */
  const papers = useData(
    async (ds) => {
      const wanted = new Set(list.flatMap((n) => (n.link?.startsWith("/d/") ? [n.link] : [])));
      if (!wanted.size) return new Map<string, DocumentSummary>();
      return new Map((await ds.allDocuments()).flatMap((d) => (wanted.has(paths.doc(d.id)) ? [[paths.doc(d.id), d]] : [])));
    },
    [list],
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      className="news"
      size="sm"
      closeLabel={t("shell.close")}
      title={t("shell.notifications")}
    >
      {!allRead && unread.length > MANY ? (
        <Button
          variant="text"
          size="sm"
          className="news__all"
          onClick={() => {
            setAllRead(true);
            saw(unread.map((n) => n.id));
          }}
        >
          {t("news.readAll")}
        </Button>
      ) : null}
      {list.length ? (
        <ul className="news__list">
          {list.map((n) => (
            <Item key={n.id} n={n} fresh={!n.readAt && !allRead} doc={n.link ? papers.data?.get(n.link) : undefined} saw={saw} onOpen={onClose} />
          ))}
        </ul>
      ) : error ? (
        <ErrorState error={error} onRetry={() => setRound((r) => r + 1)} />
      ) : all ? (
        <EmptyState art={<ArtIcon name="remind" size={72} />} title={t("news.empty.title")} description={t("news.empty.body")} headingLevel={3} />
      ) : (
        <Loading inline />
      )}
    </Dialog>
  );
}

function Item({ n, fresh, doc, saw, onOpen }: { n: AppNotification; fresh: boolean; doc: DocumentSummary | undefined; saw: News["saw"]; onOpen: () => void }) {
  const { t, fmt } = useI18n();
  const ref = useRef<HTMLLIElement>(null);
  const face = FACE[n.kind] ?? { icon: "bell" as const, hue: "cobalt" as const };

  useEffect(() => {
    if (!fresh || !ref.current) return;
    let timer = 0;
    const stop = watchNear(ref.current, 0, (inSight) => {
      window.clearTimeout(timer);
      if (inSight) timer = window.setTimeout(() => saw([n.id]), GLANCE_MS);
    });
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [fresh, n.id, saw]);

  const open = () => {
    saw([n.id]);
    onOpen();
  };
  return (
    <li ref={ref} className={cx("news__item", fresh && "news__item--new")} data-hue={face.hue} data-alarm={face.alarm}>
      <ListRow
        title={
          <>
            {fresh ? <span className="fs-visually-hidden">{t("news.new")}: </span> : null}
            {n.title}
          </>
        }
        meta={n.body}
        {...(doc ? { thumbnail: <DocThumb doc={doc} size="row" /> } : { leadingIcon: face.icon })}
        badges={
          <time className="news__time" dateTime={n.createdAt} title={fmt.dateTime(n.createdAt)}>
            <When at={n.createdAt} />
          </time>
        }
        trailing={<></>}
        {...(n.link ? { renderLink: (p) => <Link to={n.link!} {...p} onClick={open} /> } : {})}
      />
    </li>
  );
}

/** Today the hour, yesterday the word, before that the day. */
function When({ at }: { at: string }) {
  const { fmt, locale } = useI18n();
  const ago = daysBetween(new Date(at), new Date());
  return ago <= 0 ? fmt.time(at) : ago === 1 ? fmt.relativeDays(new Date(at)) : dayLabel(at, locale);
}
