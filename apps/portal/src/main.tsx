import "@freedomscan/ui/tokens.css";
import "./styles/app.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { boot } from "./boot.ts";
import { readEnv, served } from "./env.ts";
import { matchRoute } from "./routes.ts";

const env = readEnv(import.meta.env, window.location.search, window.location.origin, served(document));
const route = matchRoute(window.location.pathname, import.meta.env.BASE_URL);
const languages = navigator.languages?.length ? navigator.languages : [navigator.language];

createRoot(document.getElementById("root")!).render(<App boot={boot(env, route, window.location.search, languages)} />);
