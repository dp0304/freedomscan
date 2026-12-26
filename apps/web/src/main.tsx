import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@freedomscan/ui/tokens.css";
import "@freedomscan/ui/components.css";
import "./styles/app.css";
import { App } from "./app/App.tsx";
import { readConfig } from "./app/config.ts";
import { paths } from "./app/paths.ts";
import { loadPrefs, needsWelcome } from "./app/prefs.ts";
import { preloadPage } from "./app/routes.tsx";
import { negotiateLocale } from "./i18n/locales.ts";
import { loadAppMessages } from "./i18n/messages.ts";
import { connectPdfLibrary } from "./lib/pdfjs.ts";

const config = readConfig();
const prefs = loadPrefs();
const locale = prefs.locale ?? negotiateLocale(navigator.languages?.length ? navigator.languages : [navigator.language]);
connectPdfLibrary();

// Known here already, so nobody loads the home page only to be sent on from it.
if (needsWelcome(prefs, location.pathname)) history.replaceState(null, "", paths.welcome);
// The code of the page and the texts side by side: one after the other they take a slow line another second.
preloadPage(location.pathname);
// (no `await` out here: the pages import from the file this ends up in, and would wait for it while it waits for the texts)
void loadAppMessages(locale).then((messages) =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App config={config} locale={locale} messages={messages} />
    </StrictMode>,
  ),
);

// Offline shell (PWA). Only in production builds: the dev server serves modules, not a bundle.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const register = () => void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  // The page may have finished loading while the texts above were on their way.
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
