/** Values shown on demo lock screens so every state can be previewed (README "Demo mode"). */
export const DEMO_SECRETS = {
  password: "1234",
  extractionCode: "AB12",
  code: "123456",
} as const;

/** Every previewable scenario, listed on the demo home page. */
export const DEMO_LINKS = {
  inbox: ["demo", "demo-verify", "demo-flaky", "demo-expired", "demo-full", "demo-revoked", "demo-missing"],
  share: ["demo", "demo-password", "demo-code", "demo-email", "demo-viewonly", "demo-expired", "demo-missing"],
  handoff: ["demo", "demo-expired"],
} as const;
