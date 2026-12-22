import { getBuildData } from "../lib/build-data.ts";
import { buildRobotsTxt } from "../lib/sitemap.ts";

export function GET(): Response {
  return new Response(buildRobotsTxt(getBuildData().site), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
