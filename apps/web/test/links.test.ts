import { matchRoutes } from "react-router";
import { describe, expect, it } from "vitest";
import { appLink } from "@freedomscan/schema";
import { SETTINGS_SECTIONS, toolInfo } from "../src/app/paths.ts";
import { routes } from "../src/app/routes.tsx";

/** The addresses a server puts into its mails and notifications: every one of them led to "There's no page here". */
describe("links of the server", () => {
  const all = Object.entries(appLink).map(([name, link]) => [name, typeof link === "function" ? link("018f-abc") : link] as const);

  it.each(all)("%s has a page: %s", (_, link) => {
    const { pathname, searchParams } = new URL(link, "https://app.test");
    const match = matchRoutes(routes, pathname)!.at(-1)!;
    expect(match.route.path).not.toBe("*");
    expect(match.route.path).not.toBe("/");
    // Pages with pages of their own.
    const [, root, part] = pathname.split("/");
    if (root === "settings") expect(SETTINGS_SECTIONS.map((s) => s.id)).toContain(part);
    if (root === "tools") expect(toolInfo(part!)).toBeTruthy();
    if (root === "documents") expect(searchParams.get("folder")).toBe("018f-abc");
  });
});
