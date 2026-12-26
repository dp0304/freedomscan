import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { ParsedQuery } from "@freedomscan/core";
import type { DocumentType } from "@freedomscan/schema";
import { fieldValueLabel } from "@freedomscan/i18n/core";
import { Badge, Button, Dialog, EmptyState, FilterChip, Icon, TextField, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { ArtIcon } from "../../components/Art.tsx";
import { docTypeFace } from "../../components/doc-types.ts";
import { nameBeside } from "../../components/docFacts.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { displayPath } from "../../components/folders.tsx";
import { PageHeader, SectionHeader } from "../../components/PageHeader.tsx";
import { DocGridSkeleton, ErrorState } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { parseQuery, typeQuery } from "../../data/search.ts";
import { useI18n } from "../../i18n/index.tsx";

/** Renders a snippet with <mark> around the highlighted ranges. */
export function Snippet({ text, highlights }: { text: string; highlights: [number, number][] }) {
  const parts: React.ReactNode[] = [];
  let pos = 0;
  [...highlights]
    .sort((a, b) => a[0] - b[0])
    .forEach(([a, b], i) => {
      if (a < pos) return;
      if (a > pos) parts.push(text.slice(pos, a));
      parts.push(<mark key={i}>{text.slice(a, b)}</mark>);
      pos = b;
    });
  if (pos < text.length) parts.push(text.slice(pos));
  return <>{parts}</>;
}

/** Keys that stand for several details at once ("expires") go by the name of the most usual one. */
const KEY_NAME: Record<string, string> = { expires: "expiryDate", due: "dueDate" };

/** What the box understood — shown as chips so people learn the syntax (§8.8.4). */
export function UnderstoodChips({ parsed }: { parsed: ParsedQuery }) {
  const { t, labels, fmt, locale } = useI18n();
  const type = parsed.types[0];
  const named = (key: string): string => (key === "year" ? t("search.year") : labels.field(KEY_NAME[key] ?? key, type));
  /** Days and codes as they are written here. */
  const said = ({ key, value }: ParsedQuery["filters"][number]): string => {
    // (a number may as well be a year: 2027, not 2,027)
    if (typeof value === "number") return fmt.number(value, { useGrouping: false });
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return fmt.date(value);
    return (type && fieldValueLabel(type, key, value, locale)) || value;
  };
  const chips: string[] = [
    // As they were typed: the terms are folded for comparing (收據 → 收据).
    ...parsed.text.split(" ").filter(Boolean).map((w) => t("search.filterText", { text: w })),
    ...parsed.phrases.map((p) => t("search.filterPhrase", { text: p })),
    ...parsed.types.map((ty) => t("search.filterType", { type: labels.docType(ty) })),
    ...parsed.tags.map((tag) => t("search.filterTag", { tag })),
    ...parsed.folders.map((f) => t("search.filterFolder", { folder: f })),
    ...(parsed.exclude ?? []).map((w) => t("search.filterNot", { text: w })),
    ...parsed.filters.map((f) => `${named(f.key)} ${f.op === "~" ? ":" : f.op} ${said(f)}`),
  ];
  // Plain words stand in the box just like that: only what became a condition is worth a line.
  if (chips.length === (parsed.text ? parsed.text.split(" ").filter(Boolean).length : 0)) return null;
  return (
    <div className="understood" aria-label={t("search.understood")} role="group">
      <span className="understood__label">{t("search.understood")}</span>
      {chips.map((c) => (
        <Badge key={c} tone="primary">
          {c}
        </Badge>
      ))}
    </div>
  );
}

/** Before anything is typed: the kinds of documents there are, and the tags. */
function Browse({ onType }: { onType: (type: DocumentType) => void }) {
  const { t, labels, fmt } = useI18n();
  const docs = useData((ds) => ds.allDocuments(), []);
  const tags = useData((ds) => ds.listTags(), []);
  const types = useMemo(() => {
    const n = new Map<DocumentType, number>();
    for (const d of docs.data ?? []) n.set(d.type, (n.get(d.type) ?? 0) + 1);
    // (what is nothing in particular comes last)
    return [...n].sort((a, b) => Number(a[0] === "other") - Number(b[0] === "other") || b[1] - a[1]);
  }, [docs.data]);
  if (docs.data && !docs.data.length) return <EmptyState illustration="search" title={t("docs.emptyTitle")} description={t("search.empty")} />;
  return (
    <div className="browse">
      {types.length ? (
        <section aria-labelledby="browse-types">
          <SectionHeader id="browse-types" title={t("search.byType")} />
          <ul className="browse__types">
            {types.map(([type, count]) => {
              const face = docTypeFace(type);
              return (
                <li key={type}>
                  <button type="button" className="browse__type" data-hue={face.hue} onClick={() => onType(type)}>
                    <ArtIcon name={face.art} size={36} />
                    <span className="browse__label">{labels.docType(type)}</span>
                    <span className="browse__count">{fmt.number(count)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {tags.data?.length ? (
        <section aria-labelledby="browse-tags">
          <SectionHeader id="browse-tags" title={t("search.byTag")} />
          <div className="browse__tags">
            {tags.data.map((tag) => (
              <Link key={tag.name} to={paths.tag(tag.name)} className="tag-pill">
                <Icon name="tag" size={12} strokeWidth={2} />
                {tag.name} · {fmt.number(tag.count)}
              </Link>
            ))}
          </div>
        </section>
      ) : null}
      <p className="field-note">{t("search.empty")}</p>
    </div>
  );
}

/** So many hits are shown at first, and so many more each time somebody asks. */
const AT_ONCE = 50;

export default function SearchScreen() {
  const { t, labels, fmt, locale } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const semantic = params.get("semantic") === "1";
  const [draft, setDraft] = useState(q);
  const [parsed, setParsed] = useState<ParsedQuery | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [help, setHelp] = useState(false);

  useEffect(() => setDraft(q), [q]);
  useEffect(() => {
    let cancelled = false;
    if (!q.trim() || semantic) {
      setParsed(null);
      return;
    }
    void parseQuery(q, locale).then((p) => {
      if (!cancelled) setParsed(p);
    });
    return () => {
      cancelled = true;
    };
  }, [q, semantic, locale]);

  const asked = `${semantic} ${q}`;
  const [more, setMore] = useState({ asked, limit: AT_ONCE });
  const limit = more.asked === asked ? more.limit : AT_ONCE;
  const results = useData(
    async (ds) => {
      if (!q.trim()) return null;
      const exact = await ds.search({ q, semantic, limit });
      if (semantic || exact.hits.length) return { ...exact, closest: false };
      // Nothing has all of the words: what answers them as a question ("上個月麵包店的收據") beats an empty page.
      const answers = await ds.search({ q, semantic: true, limit });
      return { ...answers, closest: answers.hits.length > 0 };
    },
    [q, semantic, limit],
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams(params);
    if (draft.trim()) next.set("q", draft.trim());
    else next.delete("q");
    setParams(next);
  };

  const setSemantic = (on: boolean) => {
    const next = new URLSearchParams(params);
    if (on) next.set("semantic", "1");
    else next.delete("semantic");
    setParams(next);
  };

  const hits = results.data?.hits ?? [];

  return (
    <div className="page page--search">
      <PageHeader title={t("search.title")} />
      <form role="search" className="search-hero" onSubmit={submit}>
        <label htmlFor="search-field" className="fs-visually-hidden">
          {t("search.label")}
        </label>
        <Icon name={semantic ? "sparkle" : "search"} size={22} className="search-hero__icon" />
        <input
          id="search-field"
          data-page-search=""
          type="search"
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          placeholder={semantic ? t("search.semanticPlaceholder") : t("search.placeholder")}
          enterKeyHint="search"
          autoComplete="off"
          autoFocus={!q}
        />
        <Button type="submit" variant="primary" size="sm" className="search-hero__submit">
          {t("nav.search")}
        </Button>
      </form>
      <div className="search-options">
        <FilterChip selected={semantic} onChange={setSemantic} icon="sparkle">
          {t("search.semantic")}
        </FilterChip>
        <Button variant="ghost" size="sm" icon="help" aria-expanded={help} onClick={() => setHelp((h) => !h)}>
          {t("search.syntaxHelp")}
        </Button>
        {semantic ? <p className="search-options__hint">{t("search.semanticHint")}</p> : null}
      </div>
      {help ? (
        <ul className="syntax-help">
          {(["text", "not", "type", "field", "expires", "tag", "folder"] as const).map((k) => (
            <li key={k}>
              <code>{t(`search.syntax.${k}`)}</code>
            </li>
          ))}
        </ul>
      ) : null}
      {parsed ? <UnderstoodChips parsed={parsed} /> : null}

      {!q.trim() ? <Browse onType={(type) => void typeQuery(type, t("search.typeWord"), labels.docType(type)).then((typed) => setParams({ q: typed }))} /> : null}
      {results.loading && q.trim() && !results.data ? <DocGridSkeleton view="list" count={4} /> : null}
      {results.error ? <ErrorState error={results.error} onRetry={results.reload} /> : null}

      {results.data ? (
        <>
          <div className="search-summary">
            {/* (seen, the picture below says the same) */}
            <p role="status" aria-live="polite" className={hits.length ? undefined : "fs-visually-hidden"}>
              {t(results.data.closest ? "search.meant" : "search.results", { count: results.data.total ?? hits.length })}
            </p>
            {hits.length && !semantic && !results.data.closest ? (
              <Button
                variant="text"
                size="sm"
                icon="smartFolder"
                onClick={() => {
                  setSaveName(q);
                  setSaveOpen(true);
                }}
              >
                {t("search.save")}
              </Button>
            ) : null}
          </div>
          {hits.length === 0 ? (
            <EmptyState
              illustration="search"
              title={t("search.noResultsTitle")}
              description={t("search.noResultsBody")}
            />
          ) : (
            <ol className="search-results">
              {hits.map((h) => (
                <li key={h.document.id} className="search-result">
                  <span className="search-result__thumb">
                    <DocThumb doc={h.document} size="row" />
                  </span>
                  <div className="search-result__body">
                    <Link to={paths.doc(h.document.id, { q, ...(h.snippets[0] ? { page: h.snippets[0].page } : {}) })} className="search-result__title" title={h.document.title}>
                      {nameBeside(h.document.title, h.document.documentDate ?? h.document.capturedAt)}
                    </Link>
                    <p className="search-result__meta">
                      {[labels.docType(h.document.type), fmt.date(h.document.documentDate ?? h.document.capturedAt), displayPath(h.document.folderPath, t("misc.pathSep"))].join(" · ")}
                    </p>
                    {h.snippets.length ? (
                      <ul className="snippets">
                        {h.snippets.map((sn, i) => (
                          <li key={i}>
                            <Link to={paths.doc(h.document.id, { q, page: sn.page })} className="snippet">
                              <span className="snippet__page">{t("search.page", { page: sn.page })}</span>
                              <span className="snippet__text">
                                <Snippet text={sn.text} highlights={sn.highlights} />
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {h.document.tags.length ? (
                      <div className="search-result__tags">
                        {h.document.tags.map((tag) => (
                          <Link key={tag} to={paths.tag(tag)} className="tag-pill">
                            <Icon name="tag" size={12} strokeWidth={2} />
                            {tag}
                          </Link>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {results.data.nextCursor ? (
            <Button variant="secondary" className="search-more" loading={results.loading} onClick={() => setMore({ asked, limit: limit + AT_ONCE })}>
              {t("search.more")}
            </Button>
          ) : null}
        </>
      ) : null}

      {saveOpen ? (
        <Dialog
          open
          onClose={() => setSaveOpen(false)}
          title={t("search.save")}
          closeLabel={t("shell.close")}
          size="sm"
          footer={
            <>
              <Button variant="secondary" onClick={() => setSaveOpen(false)}>
                {t("act.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={!saveName.trim()}
                onClick={async () => {
                  const sf = await data.createSmartFolder({ name: saveName.trim(), query: q });
                  setSaveOpen(false);
                  toast.show({ message: t("saved.smartFolder", { name: sf.name }), tone: "success", action: { label: t("act.open"), onClick: () => navigate(paths.smartFolder(sf.id)) } });
                }}
              >
                {t("act.save")}
              </Button>
            </>
          }
        >
          <TextField label={t("search.saveName")} value={saveName} onChange={(e) => setSaveName(e.currentTarget.value)} data-autofocus="" />
        </Dialog>
      ) : null}
    </div>
  );
}
