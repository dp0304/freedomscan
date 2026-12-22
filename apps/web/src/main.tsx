import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@freedomscan/ui/tokens.css";
import "@freedomscan/ui/components.css";
import "./styles/app.css";
import { App } from "./app/App.tsx";
import { readConfig } from "./app/config.ts";
import { loadPrefs } from "./app/prefs.ts";
import { negotiateLocale } from "./i18n/locales.ts";
import { loadAppMessages } from "./i18n/messages.ts";
import { connectPdfLibrary } from "./lib/pdfjs.ts";

const config = readConfig();
const prefs = loadPrefs();
const locale = prefs.locale ?? negotiateLocale(navigator.languages?.length ? navigator.languages : [navigator.language]);
const messages = await loadAppMessages(locale);
void connectPdfLibrary();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App config={config} locale={locale} messages={messages} />
  </StrictMode>,
);

// Offline shell (PWA). Only in production builds: the dev server serves modules, not a bundle.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}
