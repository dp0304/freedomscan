# syntax=docker/dockerfile:1.7
#
# Freedomscan server (services/server) with its web app, self-hostable. AGPL-3.0-only.
# Build from the REPOSITORY ROOT (the build needs the workspace libraries):
#
#   docker build -f infra/Dockerfile -t freedomscan/server .
#
# infra/Dockerfile.dockerignore keeps node_modules, build output and .git out of the context.

ARG NODE_VERSION=24

# --- build: install the server's workspace deps, bundle it, and prove that the bundle runs alone --
FROM node:${NODE_VERSION}-slim AS build
ARG PNPM_VERSION=12.18.0
# The web app and the pages behind links (/s/…, /r/…, /h/…) come with the server, under its own address.
# SITE=false leaves them out, for a server that only the phone apps talk to.
ARG SITE=true
# Edition of the web app; the same as REGION of the server.
ARG REGION=intl-us
RUN npm install -g "pnpm@${PNPM_VERSION}" && pnpm --version
WORKDIR /src
COPY . .
# "models": the networks with which the web app reads scans (100 MB, checked against their checksums).
RUN pnpm install --frozen-lockfile --filter "@freedomscan/server..." --filter "@freedomscan/web..." --filter "@freedomscan/portal..." \
 && pnpm --filter @freedomscan/server build \
 && if [ "$SITE" = "true" ]; then \
      pnpm --filter @freedomscan/ocr models \
      && REGION="$REGION" pnpm --filter @freedomscan/server build:site; \
    fi \
 && pnpm --filter @freedomscan/server smoke

# --- runtime: Node + dist/ (the bundle, pdf.js and its canvas, the pages) + fonts for non-Latin PDF text ----
FROM node:${NODE_VERSION}-slim
# CJK + Cyrillic/Greek fonts so generated PDFs and watermarks work in every language: the server finds them by itself
# (set INSTALL_FONTS=false for a ~100 MB smaller image; such text is then refused with a clear sentence).
ARG INSTALL_FONTS=true
RUN if [ "$INSTALL_FONTS" = "true" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends fonts-dejavu-core fonts-noto-cjk \
      && rm -rf /var/lib/apt/lists/*; \
    fi

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/data

WORKDIR /app
COPY --from=build /src/services/server/dist/ ./
COPY --from=build /src/LICENSE ./LICENSE
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

# SIGTERM → graceful shutdown (finishes background work, closes the database).
CMD ["node", "--enable-source-maps", "main.js"]
