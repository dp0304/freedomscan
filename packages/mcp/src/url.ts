/**
 * save_document may take a `sourceUrl` that the server fetches to build a PDF. Defense in depth
 * against SSRF: only public https URLs pass here. The data source MUST still re-check the
 * resolved IP address when fetching (DNS rebinding) and limit size and time.
 */
export function publicHttpsUrlProblem(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "sourceUrl is not a valid URL";
  }
  if (url.protocol !== "https:") return "sourceUrl must use https";
  if (url.username || url.password) return "sourceUrl must not contain credentials";
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !host.includes(":")) return "sourceUrl must point to a public host";
  if (host === "localhost" || /\.(localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(host)) {
    return "sourceUrl must point to a public host";
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    const priv =
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224;
    if (priv) return "sourceUrl must point to a public host";
  }
  if (host.includes(":")) {
    // IPv6 literal: loopback, unspecified, link-local, unique-local, IPv4-mapped.
    if (host === "::1" || host === "::" || /^(fe8|fe9|fea|feb|fc|fd)/.test(host) || host.startsWith("::ffff:")) {
      return "sourceUrl must point to a public host";
    }
  }
  return undefined;
}
