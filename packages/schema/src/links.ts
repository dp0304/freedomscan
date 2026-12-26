/**
 * Addresses in the web app that a server writes into its mails and notifications. The web app has a page for each of
 * them (`apps/web/test/links.test.ts` looks), whatever its own links are called.
 */
export const appLink = {
  document: (id: string) => `/d/${encodeURIComponent(id)}`,
  folder: (id: string) => `/documents?folder=${encodeURIComponent(id)}`,
  /** Links through which others send papers. */
  inboxLinks: "/links?tab=inbox",
  /** Reminders: one that belongs to no document leads there. */
  reminders: "/reminders",
  /** What a connected AI asks for. */
  request: (id: string) => `/proposals/${encodeURIComponent(id)}`,
  account: "/settings/account",
  storage: "/settings/storage",
  plans: "/settings/plans",
  ai: "/settings/ai",
  family: "/settings/family",
  familyInvite: (token: string) => `/settings/family?invite=${encodeURIComponent(token)}`,
  mistakes: "/tools/mistake-book",
} as const;
