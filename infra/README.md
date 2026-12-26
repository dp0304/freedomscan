# Self-hosting Freedomscan

Run your own Freedomscan server: one container, one SQLite database, your files encrypted on your disk
(or in any S3-compatible bucket). The web app and the pages behind links (shared documents, requests,
"scan with your phone") come with it, all under one address. There are no plans, limits or payments.

| File | What |
|---|---|
| `Dockerfile` | multi-stage build of `services/server` with its web app on `node:24-slim`, runs as `node`, health check, fonts for CJK/Cyrillic PDF text |
| `Dockerfile.dockerignore` | keeps `node_modules`, build output and `.git` out of the build context (BuildKit picks it up automatically) |
| `docker-compose.yml` | the server with a named data volume, read-only root filesystem, `no-new-privileges` |
| `.env.example` | **every** setting, with defaults and explanations |

## Quick start

```sh
cd infra
cp .env.example .env          # set PUBLIC_BASE_URL; the rest can stay for a first look
docker compose up -d --build  # builds from the repository root
```

Open <http://localhost:8787>, choose this server, enter your e-mail address. Nothing sends mail yet, so
the sign-in code is in the log:

```sh
docker compose logs server | grep "console transport"
```

Without Docker (Node ≥ 24, pnpm):

```sh
pnpm install
pnpm --filter @freedomscan/ocr models        # the web app reads scans with these (125 MB); it works without
pnpm --filter @freedomscan/server build
pnpm --filter @freedomscan/server build:site # the web app and the pages behind links
cd services/server && node --env-file=../../infra/.env dist/main.js
```

`dist/` needs nothing but Node: copy it wherever the server shall run (same system and processor as the
one it was built on). In the phone apps, enter the same address as in the browser.

**The address is the one setting that matters.** Every link that leaves the server starts with
`PUBLIC_BASE_URL`. As long as that is `localhost`, links and QR codes open on this computer only. At home
take the address in your network (`http://192.168.1.20:8787`), for everybody a name with `https://`.

## Before you open it to the internet

1. **HTTPS.** Put a reverse proxy (Caddy, nginx, Traefik) in front and set `PUBLIC_BASE_URL` to the
   `https://` address. Set `TRUST_PROXY=true` when that proxy is yours: only then are strangers counted one by one, and
   not all of them as the proxy. Two of them, one behind the other (a CDN and your nginx): `TRUST_PROXY=2`. Without any
   leave it at `false`, or everybody can invent an address.
   Browsers let pages use the camera, and AI apps connect (MCP over OAuth), only with `https://`.
   For Caddy this is all of it:

   ```
   docs.example.org {
   	reverse_proxy localhost:8787
   }
   ```

   nginx needs `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` to say who asks. It takes 1 MB per upload
   unless told otherwise: `client_max_body_size 110m;` (a little more than `MAX_UPLOAD_MB`), and `proxy_read_timeout 1h;`
   for the page that waits for the phone.
2. **Mail.** `MAIL_TRANSPORT=console` only prints sign-in codes to the log. Use
   `MAIL_TRANSPORT=webhook` with a small relay to your mail provider (JSON `{from,to,subject,text}`).
   The server warns at start when production runs with the console mailer. Until then reminders,
   invitations and copies for senders are not sent either, and the web app does not offer them.
3. **Keys.** On first start the server writes an encryption key to `DATA_DIR/keys` (mode 600). Every file, the data
   cards and the passwords of drives are encrypted with it. **Back it up with the data: without it no file can be read.**
   **The database is not encrypted**: titles, the text of every page, the values that were read (numbers of IDs too) and
   mail addresses stand in it as they are, because the search needs them. Put `DATA_DIR` on an encrypted disk.
   To manage keys yourself set `DATA_ENCRYPTION_KEY` (`openssl rand -base64 32`), or
   `DATA_ENCRYPTION_KEYS="2:<new>,1:<old>"` to rotate (old keys keep old files readable).
   Set `SIGNING_SECRET` too if calendar feed URLs must survive key rotation.
4. **Who can sign up.** Anyone who can reach the server and receive your sign-in mail can create an
   account, unless you say who: `SIGN_UP_ALLOWED=anna@example.org, *@example.org`. People with an account and
   those invited into a family get in as well; everybody else gets a mail that tells them to ask you.
   With `MAIL_TRANSPORT=console` only who reads the log can sign in.
5. **Inbox links accept files from strangers.** Only the EICAR test signature is checked built-in; put a
   real scanner in front, or use `MODERATION=webhook` to reject uploads by your own rules.

## Data and backups

Everything lives in `DATA_DIR` (`/data` in the container): `freedomscan.db` (SQLite, WAL mode),
`blobs/` (encrypted files, unless `BLOB_STORE=s3`) and `keys/`. All three belong together.

```sh
# Back up
docker compose stop           # finishes what is running and closes the database
docker run --rm -v freedomscan_freedomscan-data:/data -v "$PWD:/backup" node:24-slim \
  tar czf /backup/freedomscan.tgz -C /data .
docker compose start

# Restore, on this machine or on a new one (whatever the server has now is gone afterwards)
docker compose stop           # on a new machine: docker compose create
docker run --rm -v freedomscan_freedomscan-data:/data -v "$PWD:/backup" node:24-slim \
  sh -c 'rm -rf /data/* && tar xzf /backup/freedomscan.tgz -C /data'
docker compose up -d
```

Without Docker: stop the server, copy `DATA_DIR` as a whole; to restore, put it into an empty folder and start
the server with it. Accounts, documents with their versions, links, AI connections and signed-in devices are all
back afterwards. While the server runs, take the database first (`sqlite3 freedomscan.db ".backup backup.db"`,
later named `freedomscan.db` again) and then `blobs/` and `keys/`: in this order no document lacks its file.

Keep a backup as safe as the server itself, best encrypted: the key lies beside what it locks, and the database
is readable without any.

Leaving is easy by design: every document is a normal PDF with its `document.json` embedded, and
Settings › Storage › "Export everything" produces a ZIP of all PDFs in their folders plus `index.json`/`index.csv`.
Another Freedomscan server or app reads it in again.

## Updating

```sh
git pull && docker compose up -d --build
```

Without Docker: `git pull`, the steps from above, then stop the server and start it again: it lists the files
of the web app when it starts. A page that was open meanwhile may miss a file of the version it came with; it
says so, and "Try again" loads the new one.

Database migrations run automatically at start and are forward-only — back up first.

## Settings worth knowing

- `PUBLIC_BASE_URL` — see above. `APP_BASE_URL` and `PORTAL_BASE_URL` follow it; they are only for pages
  that are hosted somewhere else.
- `PRIVACY_URL` — your privacy policy (`https://example.org/privacy`). The pages on which other people hand in or read
  documents link to it, and the web app where people sign in and under Settings › Privacy. It counts after a restart,
  nothing has to be built again.
- `REGION` — ways to sign in, AI providers and the rules for personal data (`intl-us`, `intl-eu`, `cn`; `cn`
  uses SMS sign-in and the CN AI providers), and the edition of the web app in the image. Your own server
  takes documents of every region and apps of every edition.
- `BLOB_STORE=s3` + `S3_*` — any S3-compatible store (AWS, Cloudflare R2, MinIO, Aliyun OSS). Files
  are encrypted before upload. Create the bucket first.
- `PDF_FONT_FILES` — empty: the server finds the fonts of the system for watermarks and pages in Chinese,
  Japanese, Korean, Cyrillic … and says in the log which ones (the image brings Noto Sans CJK and DejaVu Sans;
  build with `INSTALL_FONTS=false` for a smaller one).
- `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / … — built-in AI. Without keys an offline deterministic
  provider answers (useful for trying the flows, not for real answers).
- `JOBS_INTERVAL_SECONDS` — background jobs run inside the server every 60 s (0 turns them off).
- `TZ` — reminders come at nine in the morning where each person is; the web app tells the server when somebody signs
  in. This one (`Asia/Taipei`) counts for accounts that never opened it. Empty: UTC.

## Not included

- Translating in the web app needs language packs (22–34 MB per direction, 409 MB for all): run
  `pnpm --filter @freedomscan/translate models en-zh zh-en …` before the build. They are not in the image.
- No payment provider, no Apple/Google/WeChat sign-in or passkeys yet (the server answers 501).
- This Dockerfile was written for Docker BuildKit; it was not built in CI yet.
