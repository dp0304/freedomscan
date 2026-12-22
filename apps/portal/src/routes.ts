/** Tiny path router — the portal has three public routes and no navigation between them. */
export type Route =
  | { kind: "inbox"; token: string }
  | { kind: "share"; token: string }
  | { kind: "handoff"; id: string }
  | { kind: "home" }
  | { kind: "not_found" };

/** Link tokens are opaque, URL-safe and unguessable (§8.12 security). */
const TOKEN = /^[A-Za-z0-9_-]{1,128}$/;

export function matchRoute(pathname: string, base = "/"): Route {
  let path = pathname;
  const b = base.endsWith("/") ? base : `${base}/`;
  if (b !== "/" && path.startsWith(b)) path = `/${path.slice(b.length)}`;
  path = path.replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/index.html") return { kind: "home" };
  const m = /^\/([rsh])\/([^/]+)$/.exec(path);
  if (!m) return { kind: "not_found" };
  let token: string;
  try {
    token = decodeURIComponent(m[2]!);
  } catch {
    return { kind: "not_found" };
  }
  if (!TOKEN.test(token)) return { kind: "not_found" };
  switch (m[1]) {
    case "r":
      return { kind: "inbox", token };
    case "s":
      return { kind: "share", token };
    default:
      return { kind: "handoff", id: token };
  }
}
