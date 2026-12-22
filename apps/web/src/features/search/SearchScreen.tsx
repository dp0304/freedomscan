import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { ParsedQuery } from "@freedomscan/core";
import { Badge, Button, Dialog, EmptyState, FilterChip, Icon, Switch, TextField, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { displayPath } from "../../components/folders.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { parseQuery } from "../../data/search.ts";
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

/** What the box understood — shown as chips so people learn the syntax (§8.8.4). */
export function UnderstoodChips({ parsed }: { parsed: ParsedQuery }) {
  const { t, labels } = useI18n();
  const chips: string[] = [
    ...parsed.terms.map((w) => t("search.filterText", { text: w })),
    ...parsed.phrases.map((p) => t("search.filterPhrase", { text: p })),
    ...parsed.types.map((ty) => t("search.filterType", { type: labels.docType(ty) })),
    ...parsed.tags.map((tag) => t("search.filterTag", { tag })),
    ...parsed.folders.map((f) => t("search.filterFolder", { folder: f })),
    ...parsed.filters.map((f) => `${labels.field(f.key)} ${f.op === "~" ? ":" : f.op} ${String(f.value)}`),
  ];
  if (!chips.length) return null;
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

export default function SearchScreen() {
  const { t, labels, fmt } = useI18n();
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
    void parseQuery(q).then((p) => {
      if (!cancelled) setParsed(p);
    });
    return () => {
      cancelled = true;
    };
  }, [q, semantic]);

  const results = useData((ds) => (q.trim() ? ds.search({ q, semantic, limit: 50 }) : Promise.resolve(null)), [q, semantic]);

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
      <form role="search" className="search-form" onSubmit={submit}>
        <TextField
          label={t("search.label")}
          hideLabel
          icon="search"
          type="search"
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          placeholder={semantic ? t("doc.askPlaceholder") : t("search.placeholder")}
          enterKeyHint="search"
        />
        <Button type="submit" variant="primary">
          {t("nav.search")}
        </Button>
      </form>
      <div className="search-options">
        <Switch checked={semantic} onChange={setSemantic} label={t("search.semantic")} description={data.kind === "local" ? t("search.semanticLocal") : t("search.semanticHint")} />
        <Button variant="text" size="sm" icon="help" aria-expanded={help} onClick={() => setHelp((h) => !h)}>
          {t("search.syntaxHelp")}
        </Button>
      </div>
      {help ? (
        <ul className="syntax-help">
          {(["text", "type", "field", "expires", "tag"] as const).map((k) => (
            <li key={k}>
              <code>{t(`search.syntax.${k}`)}</code>
            </li>
          ))}
        </ul>
      ) : null}
      {parsed ? <UnderstoodChips parsed={parsed} /> : null}

      {!q.trim() ? <EmptyState illustration="search" title={t("search.title")} description={t("search.empty")} /> : null}
      {results.loading && q.trim() ? <Loading /> : null}
      {results.error ? <ErrorState error={results.error} onRetry={results.reload} /> : null}

      {results.data ? (
        <>
          <div className="search-summary">
            <p role="status" aria-live="polite">
              {t("search.results", { count: hits.length })}
            </p>
            {hits.length && !semantic ? (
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
              description={semantic ? undefined : t("search.noResultsBody")}
              {...(!semantic ? { action: { label: t("search.useSemantic"), onClick: () => setSemantic(true), icon: "sparkle" as const } } : {})}
            />
          ) : (
            <ol className="search-results">
              {hits.map((h) => (
                <li key={h.document.id} className="search-result">
                  <div className="search-result__head">
                    <Icon name="document" size={18} />
                    <Link to={paths.doc(h.document.id, { q, ...(h.snippets[0] ? { page: h.snippets[0].page } : {}) })} className="search-result__title">
                      {h.document.title}
                    </Link>
                  </div>
                  <p className="search-result__meta">
                    {labels.docType(h.document.type)} · {h.document.documentDate ? fmt.date(h.document.documentDate) : fmt.date(h.document.capturedAt)} ·{" "}
                    {t("search.inFolder", { folder: displayPath(h.document.folderPath, t("misc.pathSep")) })}
                  </p>
                  {h.snippets.length ? (
                    <ul className="snippets">
                      {h.snippets.map((s, i) => (
                        <li key={i}>
                          <Link to={paths.doc(h.document.id, { q, page: s.page })} className="snippet">
                            <span className="snippet__page">{t("search.page", { page: s.page })}</span>
                            <span className="snippet__text">
                              <Snippet text={s.text} highlights={s.highlights} />
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="chip-row">
                    {h.document.tags.map((tag) => (
                      <FilterChip key={tag} selected={false} icon="tag" onChange={() => navigate(paths.tag(tag))}>
                        {tag}
                      </FilterChip>
                    ))}
                  </div>
                </li>
              ))}
            </ol>
          )}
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
