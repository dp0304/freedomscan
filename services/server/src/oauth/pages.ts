import { html, raw } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";
import { PermissionLevel, type GrantDuration, type Locale } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { t } from "../i18n/messages.ts";

/**
 * What somebody sees who connects an AI app: signing in, choosing what the app may use, and a request that is no good
 * any more. The pages stand on their own (no script, no file from elsewhere, see their Content-Security-Policy) and look
 * like the apps: docs/design/visual-language.md.
 */
type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

/** Colours of packages/ui/src/tokens.css, whose names they keep: `test/connect-pages.test.ts` compares them. */
export const COLOURS = {
  light: {
    bg: "#dde8d6",
    "bg-secondary": "#eaf1e6",
    surface: "#ffffff",
    border: "#dfe7da",
    "border-control": "#717d6b",
    text: "#121a10",
    "text-secondary": "#3e4b39",
    "text-tertiary": "#53614d",
    primary: "#2f6112",
    "primary-pressed": "#234a0d",
    "primary-subtle": "#e9fad0",
    "primary-text": "#2b5912",
    "on-primary": "#ffffff",
    danger: "#b8330e",
    "danger-bg": "#ffe0d4",
    "hue-amber-tint": "#f8facb",
    "hue-amber-text": "#52550a",
    "hue-ink-tint": "#edf0eb",
    "hue-ink-text": "#2a3327",
    "focus-ring": "0 0 0 3px rgba(90, 154, 34, 0.34)",
    "shadow-sm": "0 1px 2px rgba(18, 26, 16, 0.05)",
  },
  dark: {
    bg: "#131d11",
    "bg-secondary": "#304230",
    surface: "#243423",
    border: "#304030",
    "border-control": "#7c9274",
    text: "#f2f8ee",
    "text-secondary": "#c0ceb9",
    "text-tertiary": "#b4c4ad",
    primary: "#b9f25a",
    "primary-pressed": "#cff791",
    "primary-subtle": "#2a3d19",
    "primary-text": "#cff791",
    "on-primary": "#10180c",
    danger: "#ff9f80",
    "danger-bg": "#43200f",
    "hue-amber-tint": "#2f3112",
    "hue-amber-text": "#e6ec7c",
    "hue-ink-tint": "#252d22",
    "hue-ink-text": "#d5ded0",
    "focus-ring": "0 0 0 3px rgba(185, 242, 90, 0.35)",
    "shadow-sm": "0 0 0 1px rgba(222, 250, 205, 0.05)",
  },
} as const;
const variables = (set: Record<string, string>) => Object.entries(set).map(([k, v]) => `--${k}:${v}`).join(";");

const TICK = (colour: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`)}`;
const CSS = `
:root{color-scheme:light;${variables(COLOURS.light)}}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;${variables(COLOURS.dark)}}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 16px;background:var(--bg);color:var(--text);font:400 16px/24px -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased;overflow-wrap:anywhere}
:lang(ko){word-break:keep-all}
:lang(ja){word-break:auto-phrase}
h1,.lead,.from p{text-wrap:balance}
:lang(zh) :is(h1,.lead,.from p){word-break:keep-all;overflow-wrap:anywhere}
h1,h2,p,ul,fieldset{margin:0;padding:0;border:0;min-width:0}
ul{list-style:none}
main{width:100%;max-width:440px;border-radius:20px;background:var(--surface);box-shadow:var(--shadow-sm);padding:32px}
main.wide{max-width:640px}
.pair{display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:20px}
.tile{width:56px;height:56px;border-radius:12.6px;display:grid;place-items:center;color:#10180d;background:linear-gradient(150deg,#ddfcaa 0%,#b2ee57 48%,#8fd63c 100%)}
.tile.app{background:var(--hue-ink-tint);color:var(--hue-ink-text);font-size:24px;font-weight:600}
.dots{display:flex;gap:4px}
.dots i{width:4px;height:4px;border-radius:2px;background:var(--border-control)}
h1{font-size:22px;line-height:28px;font-weight:600;text-align:center}
.lead{margin-top:8px;color:var(--text-secondary);text-align:center;font-size:15px;line-height:22px}
form.stack{display:flex;flex-direction:column;gap:16px;margin-top:24px}
.field{display:flex;flex-direction:column;gap:6px;font-size:14px;line-height:20px;font-weight:500}
input[type=text],input[type=email],input[type=tel],select{width:100%;height:44px;border:1px solid var(--border-control);border-radius:10px;background:var(--surface);color:var(--text);font:inherit;font-size:16px;font-weight:400;padding:0 12px}
input:focus-visible,select:focus-visible{outline:0;border-color:var(--primary);box-shadow:var(--focus-ring)}
button:focus-visible,a:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
button{font:inherit;font-size:15px;font-weight:500;color:inherit;cursor:pointer;border:0;border-radius:10px;background:none}
.main,.other{min-height:44px;padding:8px 20px}
.main{background:var(--primary);color:var(--on-primary)}
.main:hover{background:var(--primary-pressed)}
.other{background:var(--bg-secondary)}
.link{padding:4px 6px;margin:-4px -6px;font-size:14px;line-height:20px;font-weight:500;color:var(--primary-text);text-decoration:none;border-radius:6px}
.link:hover{text-decoration:underline}
.links{display:flex;flex-wrap:wrap;justify-content:center;gap:12px 24px}
.error{padding:10px 12px;border-radius:10px;background:var(--danger-bg);color:var(--danger);font-size:14px;line-height:20px}
.said{font-size:15px;line-height:22px;color:var(--text-secondary)}
.from{margin-top:16px;padding:12px 16px;border-radius:10px;background:var(--bg-secondary);font-size:14px;line-height:20px;text-align:center}
.from p+p{margin-top:2px}
.from b{font-weight:600;overflow-wrap:anywhere}
.from.odd{background:var(--hue-amber-tint);color:var(--hue-amber-text)}
.who{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px 14px;margin-top:12px;font-size:14px;line-height:20px;color:var(--text-tertiary)}
h2{font-size:17px;line-height:24px;font-weight:600;margin-top:28px}
.hint{font-size:14px;line-height:20px;color:var(--text-secondary);margin-top:2px}
.rows{margin-top:8px}
.rows>*{display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--border)}
.rows>:first-child{border-top:0}
.folder>svg{flex:none;color:var(--text-tertiary)}
.folder label{flex:1;min-width:0;font-weight:500}
.folder .up{color:var(--text-tertiary);font-weight:400}
.pill{display:inline-block;margin-left:8px;padding:2px 8px;border-radius:99px;font-size:12px;line-height:16px;font-weight:500;background:var(--hue-amber-tint);color:var(--hue-amber-text);vertical-align:2px}
.pick{position:relative;flex:none;width:252px;max-width:100%}
.pick select{appearance:none;-webkit-appearance:none;padding-right:36px;height:40px;font-size:15px}
.folder select:not(:has(option[value=hidden]:checked)){background:var(--primary-subtle);border-color:var(--primary);color:var(--primary-text)}
.pick option{background:var(--surface);color:var(--text)}
.pick svg{position:absolute;right:12px;top:12px;pointer-events:none;color:var(--text-tertiary)}
.check{cursor:pointer}
.check input{appearance:none;-webkit-appearance:none;flex:none;width:20px;height:20px;margin:0;border:1.5px solid var(--border-control);border-radius:6px;background:var(--surface) center/14px no-repeat}
.check input:checked{border-color:var(--primary);background-color:var(--primary);background-image:url("${TICK("#ffffff")}")}
@media (prefers-color-scheme:dark){.check input:checked{background-image:url("${TICK(COLOURS.dark["on-primary"])}")}}
.last{justify-content:space-between}
.last>label{font-weight:500}
.small{margin-top:16px;font-size:13px;line-height:18px;color:var(--text-tertiary)}
.small+.small{margin-top:8px}
.decide{position:sticky;bottom:0;display:flex;justify-content:flex-end;gap:12px;margin:24px -32px -32px;padding:16px 32px;background:var(--surface);border-top:1px solid var(--border);border-radius:0 0 20px 20px}
.decide button{min-width:120px}
footer{margin-top:20px;font-size:13px;line-height:18px;color:var(--text-tertiary);text-align:center}
@media (max-width:599px){
body{justify-content:flex-start;padding:16px 12px}
main{padding:24px 20px}
.folder,.last{flex-wrap:wrap}
.pick{width:100%}
.decide{margin:24px -20px -24px;padding:12px 20px}
.decide button{flex:1;min-width:0}
}`;

// The mark of packages/ui/src/brand.ts, black on the lime of --fs-gradient-brand in both modes.
const MARK = "M3.75 9.5V7a2 2 0 0 1 2-2h2.5M3.75 14.5V17a2 2 0 0 0 2 2h2.5M13.25 19h2.5a2 2 0 0 0 2-2v-2.5M13.25 5h7.5";
const mark = `<path d="${MARK}" transform="translate(4.2 4.2) scale(.65)" stroke="#10180d" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
const ICON = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5.4" fill="#b2ee57"/>${mark}</svg>`)}`;

const chevron = raw(`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`);
const folderIcon = raw(`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h3.7a2 2 0 0 1 1.5.7l1.1 1.3h6.7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>`);

/** The app and Freedomscan, side by side. */
const pair = (client: string): Html => html`<div class="pair" aria-hidden="true"><span class="tile app">${[...client.trim()][0]?.toUpperCase() ?? "?"}</span><span class="dots"><i></i><i></i><i></i></span><span class="tile"><svg width="56" height="56" viewBox="0 0 24 24">${raw(mark)}</svg></span></div>`;

/** The whole page; `host`: which server this is. */
export const pageOf = (p: { locale: Locale; title: string; host: string; nonce: string; wide?: boolean; main: Html }): Html =>
  html`<!doctype html><html lang="${p.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${p.title}</title><link rel="icon" href="${ICON}"><style nonce="${p.nonce}">${raw(CSS)}</style></head><body><main class="${p.wide ? "wide" : ""}">${p.main}</main><footer>${t(p.locale, "brand")} · ${p.host}</footer></body></html>`;

export const brokenMain = (locale: Locale, why = t(locale, "error.body")): Html => html`<h1>${t(locale, "error.title")}</h1><p class="lead">${why}</p>`;

/** An app that wants in: what it calls itself, and where the answer goes. Only the second one is certain. */
export interface Applicant {
  name: string;
  /** "claude.ai"; null: an app on the device where this page is open. */
  host: string | null;
  /** The address belongs to a company that is known for such an app. */
  known: boolean;
}

function addressOf(locale: Locale, { name, host, known }: Applicant): Html {
  if (host === null) return html`<div class="from odd"><p>${t(locale, "connect.here")}</p></div>`;
  const [before, after] = t(locale, "connect.from").split("{host}");
  return html`<div class="from${known ? "" : " odd"}"><p>${before}<b dir="ltr">${host}</b>${after}</p>${known ? "" : html`<p>${t(locale, "connect.unknown", { client: name })}</p>`}</div>`;
}

/** What goes wrong while signing in: a wrong code, an address that is none, too many tries, a message that won't go out. */
export type SignInTrouble = "code" | "email" | "phone" | "wait" | "failed";

export interface SignInState {
  /** What somebody typed. */
  target?: string;
  /** Where the code went: to them, or into the log of the server. */
  sent?: "message" | "log";
  trouble?: SignInTrouble;
}

export function signInMain(deps: AppDeps, p: { locale: Locale; app: Applicant; request: string; csrf: string; by: { email: boolean; phone: boolean } } & SignInState): Html {
  const { locale, app, by } = p;
  const { word } = deps.libs.i18n;
  const says: Record<SignInTrouble, () => string> = {
    code: () => word("error.wrongCode", locale),
    email: () => t(locale, "login.bad_email"),
    phone: () => t(locale, "login.bad_phone"),
    wait: () => word("error.rateLimited", locale),
    failed: () => word("error.generic", locale),
  };
  const trouble = p.trouble ? html`<p class="error" role="alert" id="trouble">${says[p.trouble]()}</p>` : "";
  const wrong = p.trouble ? raw(' aria-invalid="true" aria-describedby="trouble"') : "";
  const hidden = html`<input type="hidden" name="request" value="${p.request}"><input type="hidden" name="csrf" value="${p.csrf}">`;
  const head = html`${pair(app.name)}<h1>${t(locale, "login.title")}</h1><p class="lead">${t(locale, "login.intro", { client: app.name })}</p>${addressOf(locale, app)}`;
  if (!p.sent) {
    const [label, type, fill] = by.email && by.phone ? (["login.email_or_phone", "text", "email"] as const) : by.phone ? (["login.phone", "tel", "tel"] as const) : (["login.email", "email", "email"] as const);
    // `novalidate`: the browser would say in its own words, and another language, what the page says itself.
    return html`${head}<form class="stack" method="post" action="/oauth/login" novalidate>${hidden}
<label class="field">${t(locale, label)}<input name="target" type="${type}" autocomplete="${fill}" autocapitalize="none" spellcheck="false" required maxlength="254" value="${p.target ?? ""}" autofocus${wrong}></label>
${trouble}<button class="main">${t(locale, "login.send")}</button></form>`;
  }
  return html`${head}<form class="stack" method="post" action="/oauth/login" novalidate>${hidden}<input type="hidden" name="target" value="${p.target ?? ""}">
<p class="said">${t(locale, p.sent === "log" ? "login.code_in_log" : "login.code_sent", { target: p.target ?? "" })}</p>
<label class="field">${t(locale, "login.code")}<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" required maxlength="12" autofocus${wrong}></label>
${trouble}<button class="main">${word("common.signIn", locale)}</button>
<div class="links"><button class="link" name="again" value="1">${t(locale, "login.again")}</button><a class="link" href="/oauth/authorize?request=${encodeURIComponent(p.request)}">${t(locale, "login.other")}</a></div></form>`;
}

const DURATIONS: GrantDuration[] = ["1h", "30d", "forever"];

export interface ConsentFolder {
  id: string;
  /** "Home/Bills" */
  path: string;
  sensitive: boolean;
}

/** Everything starts hidden: what an app may see is chosen, never left over. */
export function consentMain(deps: AppDeps, p: { locale: Locale; app: Applicant; request: string; csrf: string; who: string; folders: ConsentFolder[] }): Html {
  const { locale, app } = p;
  const client = app.name;
  const { word, permissionLabel } = deps.libs.i18n;
  const hidden = html`<input type="hidden" name="request" value="${p.request}"><input type="hidden" name="csrf" value="${p.csrf}">`;
  const levels = PermissionLevel.options.map((level) => html`<option value="${level}"${level === "hidden" ? raw(" selected") : ""}>${permissionLabel(level, locale)}</option>`);
  const row = (f: ConsentFolder) => {
    const parts = f.path.split("/");
    const name = parts.pop()!;
    return html`<li class="folder">${folderIcon}<label for="f-${f.id}">${parts.length ? html`<span class="up">${parts.join(" › ")} › </span>` : ""}${name}${f.sensitive ? html` <span class="pill">${word("sensitivity.sensitive", locale)}</span>` : ""}</label><span class="pick"><select id="f-${f.id}" name="level_${f.id}">${levels}</select>${chevron}</span></li>`;
  };
  const check = (name: string, label: string) => html`<label class="check"><input type="checkbox" name="${name}" value="1"><span>${label}</span></label>`;
  return html`${pair(client)}<h1>${t(locale, "consent.title", { client })}</h1><p class="lead">${t(locale, "consent.intro", { client })}</p>${addressOf(locale, app)}
<form class="who" method="post" action="/oauth/login">${hidden}<span>${t(locale, "consent.signed_in_as", { who: p.who })}</span><button class="link" name="other" value="1">${t(locale, "consent.other")}</button></form>
<form method="post" action="/oauth/consent">${hidden}
<h2>${t(locale, "consent.folders")}</h2>${
    p.folders.length
      ? html`<p class="hint">${t(locale, "consent.hint", { hidden: permissionLabel("hidden", locale) })}</p><ul class="rows">${p.folders.map(row)}</ul>`
      : html`<p class="hint">${t(locale, "consent.none")}</p>`
  }
<h2>${t(locale, "consent.extra")}</h2><div class="rows">${check("profile_cards", t(locale, "consent.profile_cards"))}${check("share_links", t(locale, "consent.share_links"))}
<div class="last"><label for="duration">${t(locale, "consent.duration")}</label><span class="pick"><select id="duration" name="duration">${DURATIONS.map((d) => html`<option value="${d}"${d === "30d" ? raw(" selected") : ""}>${word(`permission.duration.${d}`, locale)}</option>`)}</select>${chevron}</span></div></div>
<p class="small">${t(locale, "consent.rules", { propose: permissionLabel("propose", locale) })}</p><p class="small">${word("ai.thirdPartyNotice", locale)}</p>
<div class="decide"><button class="other" name="decision" value="deny">${word("common.deny", locale)}</button><button class="main" name="decision" value="allow">${word("common.allow", locale)}</button></div></form>`;
}
