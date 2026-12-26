/** What a server sends may be anything; a link, or a way to pay, leads to a web page. */
export const webPage = (address: string | null | undefined): string | null => (address && /^https?:\/\//i.test(address) ? address : null);
