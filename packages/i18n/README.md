# @freedomscan/i18n

Shared UI strings and formatting for Freedomscan / 自由掃描 in 10 locales (design doc §4.3): `en`, `zh-Hans`, `zh-Hant`, `ja`, `ko`, `es`, `pt`, `fr`, `de`, `it`.

Pure TypeScript for React Native/Hermes, browsers and Node: no Node/DOM APIs, **own CLDR plural rules** (Hermes has no `Intl.PluralRules`), own deterministic number/date/money/byte formatting from CLDR data. `Intl.NumberFormat` is only tried, inside `try/catch`, for exotic options (compact notation, units, significant digits).

## API

```ts
const t = createTranslator("zh-Hant", { "zh-Hant": { "screen.title": "…" } }); // app strings via `extra`
t.t("status.savedTo", { path: "Google 雲端硬碟 › 自由掃描 › 收據" });          // 已存到 Google 雲端硬碟 › 自由掃描 › 收據
t.t("common.pages", { count: 3 }); t.has("common.save");

negotiateLocale("zh-HK,zh;q=0.9,en;q=0.8")      // "zh-Hant"; also arrays / navigator.languages, optional `available`
localeName("zh-Hant")                            // "繁體中文"
getCatalog(locale)                               // copy of the shared catalog

docTypeLabel, fieldLabel(key, locale, docType?), folderLabel(key, locale, { year }?), modeLabel, useCaseLabel,
useCaseDescription, shortcutLabel, storageLabel, syncStateLabel, permissionLabel, permissionDescription,
reminderLabel, planLabel, brandName(locale), countryName(code, locale)
idPhotoSpecName(spec, locale), packetTemplateTitle / packetTemplateDescription(template, locale),
packetItemLabel(requirement, locale), destinationName(preset, locale)   // @freedomscan/regions data, literal fallback

formatDate(date, locale, { style: "short" | "medium" | "long", country?, dateFormat? })
formatMoney(24.99, "USD", locale, opts?)         // major units; NT$ and yen go without decimals, an amount that has some keeps them (NT$60.5)
formatMinorUnits(2499, "USD", locale, opts?)     // minor units (PlanPrice)
formatBytes(bytes, locale), formatNumber(n, locale, Intl.NumberFormatOptions?)
formatRelativeDays(target, locale, now?)         // "還有 255 天", "in 255 days", "3 days ago"
pluralCategory, formatMessage, parseMessage, messageArguments, parseAcceptLanguage, matchLocale
```

### Lazy catalogs: `@freedomscan/i18n/core`

`@freedomscan/i18n` registers all ten catalogs when it is imported. That is simple but large: each catalog is about 14 KB gzip, about 137 KB for all ten (measured on source). Bundles that care about first load should import `@freedomscan/i18n/core` instead (about 18 KB gzip). It has the same API (translator, negotiation, `format*`, labels) but no catalogs. Catalogs then come in one at a time through dynamic `import()`:

```ts
import { createTranslator, loadCatalog, negotiateLocale } from "@freedomscan/i18n/core";
const locale = negotiateLocale(navigator.languages);
await Promise.all([loadCatalog(locale), loadCatalog("en")]); // en = fallback layer
const t = createTranslator(locale); // translators read the registry at lookup time, so later loads show up
```

Before a catalog is loaded, `t()` falls back to the key and the label helpers fall back to a humanized key ("Pay stub"). `isCatalogLoaded(locale)` and `registerCatalog(locale, messages)` are exported for custom loaders. `getCatalog(locale)` returns a copy of what is registered (`{}` if nothing is).

Lookup order in `t()`: `extra[locale]` → shared `[locale]` → `extra.en` → shared `en` → the key. A fallback message is formatted with the plural rules of the language it is written in. `t()` never throws: a missing parameter renders as `{name}`, a malformed message renders raw.

### Message syntax (ICU-lite)

`{name}`, `{n, number}`, `{d, date, long}`, `{count, plural, =0 {…} one {# item} other {# items}}` (with `offset:`), `{x, select, a {…} other {…}}`. Apostrophes quote: `''` is a literal `'`, `'{…}'` is literal text; any other apostrophe is literal. Numeric parameters are grouped per locale, so pass years and ids as strings.

## Catalog

`src/catalogs/en.ts` is the source; every other locale is typed `Record<MessageKey, string>` and tested to have the same keys and the same placeholders.

Namespaces: `app.*`, `nav.*`, `common.*`, `home.*`, `docType.*`, `field.*` (plus type-specific `field.<docType>.<key>`), `sex.*`, `folder.*`, `mode.*`, `use.*` (+ `.desc`), `shortcut.*`, `tool.*`, `plan.*`, `sync.*`, `permission.*` (+ `.desc`), `reminder.*`, `storage.*`, `status.*`, `confidence.*`, `sensitivity.*`, `onboarding.*`, `consent.*`, `empty.*`, `error.*`, `ai.*`, `share.*`, `inbox.*`, `packet.*`, `mistake.*`, `exam.*`, `family.*`, `idPhoto.*`, `spec.*`, `country.*`, and data keys mirroring `@freedomscan/regions` ids: `idPhotoSpec.<id>`, `packetTemplate.<id>` (+ `.desc`), `packetItem.<requirement id>`, `destination.<id>`.

Style (§12.10): plain, specific, no hype, no exclamation marks; say where things went. Brand: “Freedomscan”; 「自由掃描」 in zh-Hant, “自由扫描” in zh-Hans. zh-Hant uses Taiwan wording (裝置、雲端硬碟、儲存、匯入、考卷); zh-Hans uses mainland wording (本机、网盘、保存、导入、试卷、材料包, 《用户协议》). Per-language conventions are listed at the top of each catalog file: es neutral with *tú*; pt Brazilian with *você*; fr with *vous*, U+202F before `? ! ;` and U+00A0 before `:` and inside « »; de with *du* and „…“; it with *tu*. ja uses です・ます and ko uses 해요체. Use typographic apostrophes (’) in fr/it/pt/de/es, because a straight `'` is quoting syntax (tested). Words chosen to avoid clashes: packet = “Pièces à fournir” (fr; “dossier” is the folder), “Mappe” (de), “pratica” (it), “kit” (pt). bill vs invoice = “Facture du foyer” / “Haushaltsrechnung” / “bolletta”.

### Adding or changing strings

1. Add the key to `en.ts` (with a translator comment if the context isn't obvious).
2. Add it to every other catalog; TypeScript fails until you do.
3. Keep the same placeholder names. CJK catalogs may replace a plural with plain `{count}`.
4. Run the tests.

## Run

```sh
pnpm --filter @freedomscan/i18n typecheck
pnpm --filter @freedomscan/i18n test
```
