# Self-hosting Freedomscan

Run your own Freedomscan server: one container, one SQLite database, your files encrypted on your disk
(or in any S3-compatible bucket). With `SELF_HOSTED=true` there are no plans, limits or payments.

| File | What |
|---|---|
| `Dockerfile` | multi-stage build of `services/server` into one bundled `main.js` on `node:24-slim`, runs as `node`, health check, fonts for CJK/Cyrillic PDF text |
| `Dockerfile.dockerignore` | keeps `node_modules`, build output and `.git` out of the build context (BuildKit picks it up automatically) |
| `docker-compose.yml` | the server with a named data volume, read-only root filesystem, `no-new-privileges` |
| `.env.example` | **every** setting, with defaults and explanations |

## Quick start

```sh
cd infra
cp .env.example .env          # edit PUBLIC_BASE_URL, APP_BASE_URL, PORTAL_BASE_URL, mail …
docker compose up -d --build  # builds from the repository root
curl http://localhost:8787/v1/health
# → {"ok":true,"region":"intl-us","version":"0.1.0"}
```

Without Docker (Node ≥ 24, pnpm):

```sh
pnpm install
pnpm --filter @freedomscan/server build
cd services/server && SELF_HOSTED=true DATA_DIR=/var/lib/freedomscan node dist/main.js
```

Point the apps at your server with its `PUBLIC_BASE_URL`.

## Before you open it to the internet

1. **HTTPS.** Put a reverse proxy (Caddy, nginx, Traefik) in front and set `PUBLIC_BASE_URL` to the
   `https://` address. Set `TRUST_PROXY=true` only when the proxy is yours, so rate limits see real IPs.
   Remote AI apps (MCP over OAuth) expect an `https://` server.
2. **Mail.** `MAIL_TRANSPORT=console` only prints sign-in codes to the log. Use
   `MAIL_TRANSPORT=webhook` with a small relay to your mail provider (JSON `{from,to,subject,text}`).
   The server warns at start when production runs with the console mailer.
3. **Keys.** On first start the server writes an encryption key to `DATA_DIR/keys` (mode 600). Every
   file and secret is encrypted with it. **Back it up with the data — without it nothing can be read.**
   To manage keys yourself set `DATA_ENCRYPTION_KEY` (`openssl rand -base64 32`), or
   `DATA_ENCRYPTION_KEYS="2:<new>,1:<old>"` to rotate (old keys keep old files readable).
   Set `SIGNING_SECRET` too if calendar feed URLs must survive key rotation.
4. **Who can sign up.** Anyone who can reach the server and receive your sign-in mail can create an
   account. Keep the server private (VPN, proxy auth) if that is not what you want — an allowlist
   setting is on the TODO list.
5. **Inbox links accept files from strangers.** Only the EICAR test signature is checked built-in; put a
   real scanner in front, or use `MODERATION=webhook` to reject uploads by your own rules.

## Data and backups

Everything lives in `DATA_DIR` (`/data` in the container): `freedomscan.db` (SQLite, WAL mode),
`blobs/` (encrypted files, unless `BLOB_STORE=s3`) and `keys/`. Back up the whole directory. For a
consistent database copy while running, use `sqlite3 freedomscan.db ".backup backup.db"`, or stop the
container (`docker compose stop`, which shuts down gracefully) and copy the volume.

Leaving is easy by design: every document is a normal PDF with its `document.json` embedded, and
`POST /v1/export` (Settings → Export) produces a ZIP of all PDFs plus `index.json`/`index.csv`.

## Updating

```sh
git pull && docker compose up -d --build
```

Database migrations run automatically at start and are forward-only — back up first.

## Settings worth knowing

- `REGION` — one server serves one region (`intl-us`, `intl-eu`, `cn`); apps pinned to another region
  are refused, editions never mix. `cn` uses SMS sign-in and the CN AI providers.
- `BLOB_STORE=s3` + `S3_*` — any S3-compatible store (AWS, Cloudflare R2, MinIO, Aliyun OSS). Files
  are encrypted before upload. Create the bucket first.
- `PDF_FONT_FILES` — fonts for generated PDFs in non-Latin scripts; the image sets DejaVu Sans + Noto
  Sans CJK (build with `--build-arg INSTALL_FONTS=false` for a smaller image).
- `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / … — built-in AI. Without keys an offline deterministic
  provider answers (useful for trying the flows, not for real answers).
- `JOBS_INTERVAL_SECONDS` — background jobs run inside the server every 60 s (0 turns them off).

## Not included

- The web app and the share/inbox portal are separate static builds (`apps/web`, `apps/portal`);
  serve them from your proxy. The portal needs `index.html` for `/s/*`, `/r/*`, `/h/*`.
- No payment provider, no Apple/Google/WeChat sign-in or passkeys yet (the server answers 501).
- This Dockerfile was written for Docker BuildKit; it was not built in CI yet.
