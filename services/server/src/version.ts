/** Injected by the esbuild bundle (`define`); falls back to the package version in dev/tests. */
declare const __FREEDOMSCAN_VERSION__: string | undefined;

export const SERVER_VERSION: string = typeof __FREEDOMSCAN_VERSION__ === "string" ? __FREEDOMSCAN_VERSION__ : "0.1.0-dev";
