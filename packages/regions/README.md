# @freedomscan/regions

Region profiles and the open spec database for Freedomscan / 自由掃描.

- **Region profiles** (design doc §4.2): everything that differs between `intl-us`, `intl-eu` and `cn` — brand, locales, login methods, payment methods, storage providers (§8.1 table + §8.9.4 notes), AI providers and tiers (§8.17), plan prices (§10), share/inbox rules (§8.11–8.12), legal flags (§8.1 step 0, PIPL), domains, data residency.
- **Country defaults**: paper size, numeric date order, currency, default UI locale for ~70 countries.
- **Spec database** (§8.13, §11, App. D/E): ID photo specs, packet templates, destination presets, tax form types.

Pure TypeScript, no runtime dependencies besides `@freedomscan/schema`; runs on React Native/Hermes.

## API

```ts
getRegionProfile(code) / listRegionProfiles()
brandName(region, locale)                       // Freedomscan / 自由掃描 / 自由扫描
getCountryDefaults("en-GB")                     // { country: "GB", paper: "A4", dateFormat: "DMY", currency: "GBP", defaultLocale: "en" }
getDigitalConsentAge(country)                   // GDPR Art. 8 per member state, COPPA 13, PIPL 14; default 16
normalizeCountry(input)                         // "us" | "en-US" | "UK" → "US" | "US" | "GB"
listIdPhotoSpecs({ country?, edition? }) / getIdPhotoSpec(id)
listPacketTemplates({ edition?, country?, includeGeneric? }) / getPacketTemplate(id)
listDestinationPresets({ edition?, country?, includeGeneric? }) / getDestinationPreset(id)
listTaxFormTypes(country?)
isVerified(entry)                               // source.checkedAt !== null
parseAnyOfGroup / groupPacketRequirements / isPacketComplete
```

Conventions:

- **Money is in minor units** everywhere (`plans`, `aiTopUp.price`), like `PlanPrice`.
- Returned objects are shared and **frozen**; copy before modifying.
- Data `name` / `title` / `label` fields are English literals. UI text comes from `@freedomscan/i18n` keys by id: `idPhotoSpec.<id>`, `packetTemplate.<id>` and `.desc`, `packetItem.<requirement id>`, `destination.<id>`, `country.<CC>`, `idPhoto.purpose.<purpose>`, `storage.<kind>` (`nameKey`). A test checks that every id has a key.
- `country` is ISO 3166-1 alpha-2, `"EU"` for Schengen-wide specs, `"generic"` for templates and presets that apply anywhere. Country filters include `generic` entries unless `includeGeneric: false`.
- The CN edition does not list Taiwan document specs (`tw-passport`, `tw-id-card`).

### `anyOfGroup` (alternatives in packet templates)

The value is `group` or `group/option`. Requirements that share a `group` are alternatives: the group is met when one option is met. Requirements with the same `group/option` form one option and must all be met. A plain `group` makes each requirement its own option.

- I-9: List A = `i9/a`; List B and List C = `i9/bc` → List A alone, or List B + List C.
- US rental: pay stubs and employment letter are both `income` → either one.

`isPacketComplete(requirements, isMet)` applies this rule.

## Data license and verification

Spec data (`src/specs/**`, country tables) is licensed **CC BY-SA 4.0**; the code is AGPL-3.0-only.

Every entry carries `source: { url, checkedAt, note? }`. `checkedAt` is set only when **every field we set** was confirmed against the official page on that date. `null` means "not verified": the app must show `spec.unverified` and link the official source. **Every template must be checked against its official source before launch** (§8.13, §16).

Verified on 2026-12-21: ID photos `gb-passport`, `ca-passport`, `ca-visa`, `jp-passport` (via Osaka Prefecture; MOFA blocked), `kr-passport`, `tw-passport`, `hk-passport`, `cn-id-card`, `cn-visa`, `es-dni`, `fr-passport-id`, `de-passport-id`, `it-passport`; templates `us-i9-employment`, `uk-standard-visitor-visa`; preset `uscis-online-evidence`.

Not verified (official site blocked automated access, or no single official source): `us-passport`, `us-visa`, `au-passport`, `schengen-visa`, `tw-id-card`, `cn-passport`, `es-passport`, `pt-passport`, `br-passport`, `mx-passport`, the conventional sizes (`cn-1inch`, `cn-2inch`, `br-3x4`, `mx-infantil`), all other templates and presets. Notes on each entry say what was partly confirmed.

Deviations from App. D/E found while verifying:

- UK visitor visa: GOV.UK says not to send hotel/flight bookings or travel insurance as evidence, so those items were dropped; proof of funds and home ties are recommended, not required.
- Spain: DNI verified (26 × 32 mm, white); passport kept separate and unverified. Italy: passport only.
- Germany: since 1 May 2025 only digital photos from the authority or a certified photographer are accepted.
- France: white background is not accepted (light blue or light grey).

Also flagged in the profiles: OpenAI/Gemini model ids and all CN providers (`verifyBeforeLaunch`, CN: filed models only), EU prices (`pricesArePlaceholders`), the domains of every edition (`domainsArePlaceholders`: none is registered yet, CN also waits for its ICP filing; they end in `.invalid`, and nothing may link to them or to `legal.privacyPolicyUrl` / `termsUrl` until then), US state auto-renewal notices and digital-consent ages (legal review).

## Contributing

1. Edit the entry in `src/specs/*.ts` (or `src/countries.ts`).
2. Cite the official page in `source.url`. Set `checkedAt` to the date you checked it only if every value you set appears there; otherwise keep `null` and explain in `source.note`.
3. Add the i18n keys for new ids in `packages/i18n/src/catalogs/*.ts`.
4. Run the tests.

## Run

```sh
pnpm --filter @freedomscan/regions typecheck
pnpm --filter @freedomscan/regions test
```

`test/` imports `packages/i18n/src/catalogs/en.ts` (test only) to check key coverage; runtime code imports only `@freedomscan/schema`.
