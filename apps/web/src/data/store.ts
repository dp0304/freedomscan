/**
 * Minimal key-value persistence for local mode. `IdbStore` uses IndexedDB (the browser's own
 * storage — nothing leaves this device); `MemoryStore` is for tests and private windows where
 * IndexedDB is unavailable.
 */
export const STORE_NAMES = ["folders", "documents", "files", "smartFolders", "packets", "profileCards", "thumbnails", "meta"] as const;
export type StoreName = (typeof STORE_NAMES)[number];

export interface LocalStore {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  getAll<T>(store: StoreName): Promise<T[]>;
  put<T>(store: StoreName, key: string, value: T): Promise<void>;
  delete(store: StoreName, key: string): Promise<void>;
  clear(store: StoreName): Promise<void>;
  /** Keys starting with prefix (used for `files`: `${docId}@${version}`). */
  keys(store: StoreName): Promise<string[]>;
}

export class MemoryStore implements LocalStore {
  private data = new Map<StoreName, Map<string, unknown>>();
  private table(store: StoreName) {
    let t = this.data.get(store);
    if (!t) {
      t = new Map();
      this.data.set(store, t);
    }
    return t;
  }
  async get<T>(store: StoreName, key: string) {
    return structuredClone(this.table(store).get(key)) as T | undefined;
  }
  async getAll<T>(store: StoreName) {
    return [...this.table(store).values()].map((v) => structuredClone(v)) as T[];
  }
  async put<T>(store: StoreName, key: string, value: T) {
    this.table(store).set(key, structuredClone(value));
  }
  async delete(store: StoreName, key: string) {
    this.table(store).delete(key);
  }
  async clear(store: StoreName) {
    this.table(store).clear();
  }
  async keys(store: StoreName) {
    return [...this.table(store).keys()];
  }
}

const DB_VERSION = 1;

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class IdbStore implements LocalStore {
  private dbPromise: Promise<IDBDatabase>;

  constructor(name = "freedomscan-local", factory: IDBFactory = indexedDB) {
    this.dbPromise = new Promise((resolve, reject) => {
      const req = factory.open(name, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORE_NAMES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("IndexedDB is blocked by another tab"));
    });
  }

  private async tx(store: StoreName, mode: IDBTransactionMode) {
    const db = await this.dbPromise;
    return db.transaction(store, mode).objectStore(store);
  }

  async get<T>(store: StoreName, key: string) {
    return (await promisify((await this.tx(store, "readonly")).get(key))) as T | undefined;
  }
  async getAll<T>(store: StoreName) {
    return (await promisify((await this.tx(store, "readonly")).getAll())) as T[];
  }
  async put<T>(store: StoreName, key: string, value: T) {
    await promisify((await this.tx(store, "readwrite")).put(value, key));
  }
  async delete(store: StoreName, key: string) {
    await promisify((await this.tx(store, "readwrite")).delete(key));
  }
  async clear(store: StoreName) {
    await promisify((await this.tx(store, "readwrite")).clear());
  }
  async keys(store: StoreName) {
    return ((await promisify((await this.tx(store, "readonly")).getAllKeys())) as IDBValidKey[]).map(String);
  }

  async close() {
    (await this.dbPromise).close();
  }
}

/** IndexedDB when available and working, otherwise memory (with a flag so the UI can say so). */
export async function openLocalStore(): Promise<{ store: LocalStore; persistent: boolean }> {
  if (typeof indexedDB !== "undefined") {
    try {
      const store = new IdbStore();
      await store.keys("meta");
      return { store, persistent: true };
    } catch {
      // Private mode in some browsers: fall through.
    }
  }
  return { store: new MemoryStore(), persistent: false };
}
