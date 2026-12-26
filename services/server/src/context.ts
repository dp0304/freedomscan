import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ServerConfig } from "./config.ts";
import { Db } from "./db/db.ts";
import { uploadSize } from "./http/multipart.ts";
import { RateLimiter } from "./http/rate-limit.ts";
import { Room } from "./http/room.ts";
import { createLibs, type Libs } from "./lib/index.ts";
import type { RegionPolicy } from "./lib/regions.ts";
import { createTransports, type Mailer, type PushSender, type SmsSender } from "./notify/transports.ts";
import { createScanHooks, type ContentModerator, type VirusScanner } from "./scan/hooks.ts";
import { refreshSearchIndex } from "./services/search.ts";
import { EncryptedBlobStore, LocalDiskBlobStore, S3BlobStore, type BlobStore } from "./storage/blobs.ts";
import { PackedBlobStore } from "./storage/packed.ts";
import { Keyring } from "./util/crypto.ts";
import { createLogger, errorFields, type Logger } from "./util/logger.ts";
import { systemClock, type Clock } from "./util/time.ts";

/** In-process pub/sub used by the phone hand-off SSE stream. */
export class EventBus {
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();
  on(channel: string, fn: (payload: unknown) => void): () => void {
    let set = this.listeners.get(channel);
    if (!set) this.listeners.set(channel, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (set!.size === 0) this.listeners.delete(channel);
    };
  }
  emit(channel: string, payload: unknown): void {
    for (const fn of this.listeners.get(channel) ?? []) fn(payload);
  }
}

/** Tracks fire-and-forget work (export jobs, notification delivery) so tests and shutdown can await it. */
export class Background {
  private readonly pending = new Set<Promise<unknown>>();
  constructor(private readonly log: Logger) {}
  run(name: string, fn: () => Promise<unknown>): void {
    const p = (async () => {
      try {
        await fn();
      } catch (err) {
        this.log.error("background task failed", { task: name, ...errorFields(err) });
      }
    })();
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }
}

export interface AppDeps {
  config: ServerConfig;
  db: Db;
  blobs: PackedBlobStore;
  keyring: Keyring;
  mailer: Mailer;
  sms: SmsSender;
  push: PushSender;
  scanner: VirusScanner;
  moderator: ContentModerator;
  clock: Clock;
  libs: Libs;
  log: Logger;
  limiter: RateLimiter;
  /** For the files of people without an account. */
  strangersRoom: Room;
  policy: RegionPolicy;
  bus: EventBus;
  background: Background;
  /** Deliver notifications right after they are queued (off in tests → call `flushOutbox`). */
  autoFlush: boolean;
}

export type DepsOverrides = Partial<Omit<AppDeps, "libs" | "blobs">> & { libs?: Partial<Libs>; blobs?: BlobStore };

/** Dev/self-host convenience: a generated key in DATA_DIR/keys (back it up together with the data!). */
function localKeyring(config: ServerConfig, log: Logger): Keyring {
  const dir = join(config.dataDir, "keys");
  const file = join(dir, "encryption.key");
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, `1:${Keyring.generateKey()}\n`, { mode: 0o600 });
    log.warn("generated a data encryption key; back up DATA_DIR/keys together with your data", {});
  }
  return Keyring.parse(readFileSync(file, "utf8").trim(), config.signingSecret);
}

export function createDeps(config: ServerConfig, o: DepsOverrides = {}): AppDeps {
  const log = o.log ?? createLogger(config.logLevel);
  const keyring = o.keyring ?? (config.encryptionKeys ? Keyring.parse(config.encryptionKeys, config.signingSecret) : localKeyring(config, log));
  const clock = o.clock ?? systemClock;
  const db = o.db ?? new Db(config.databasePath);
  const refolded = refreshSearchIndex(db);
  if (refolded) log.info("search index folded again", { pages: refolded });
  let blobs = o.blobs;
  if (!blobs) {
    const inner =
      config.blobStore.kind === "s3" ? new S3BlobStore(config.blobStore) : new LocalDiskBlobStore(join(config.dataDir, "blobs"));
    blobs = new EncryptedBlobStore(inner, keyring);
  }
  const transports = createTransports(config, log);
  const hooks = createScanHooks(config);
  const libs = createLibs(config, log, o.libs);
  return {
    config,
    db,
    blobs: new PackedBlobStore(blobs),
    keyring,
    mailer: o.mailer ?? transports.mailer,
    sms: o.sms ?? transports.sms,
    push: o.push ?? transports.push,
    scanner: o.scanner ?? hooks.scanner,
    moderator: o.moderator ?? hooks.moderator,
    clock,
    libs,
    log,
    limiter: o.limiter ?? new RateLimiter(clock),
    strangersRoom: o.strangersRoom ?? new Room(2 * uploadSize(config.maxUploadBytes)),
    policy: o.policy ?? libs.regions.policy(config.region),
    bus: o.bus ?? new EventBus(),
    background: o.background ?? new Background(log),
    autoFlush: o.autoFlush ?? true,
  };
}
