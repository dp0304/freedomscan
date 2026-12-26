/** Long work keeps the one thread busy: here other requests get their turn before it goes on. */
export const othersFirst = (): Promise<void> => new Promise((done) => setImmediate(done));
