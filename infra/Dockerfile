# syntax=docker/dockerfile:1.7
#
# Freedomscan API server (services/server), self-hostable. AGPL-3.0-only.
# Build from the REPOSITORY ROOT (the build needs the workspace libraries):
#
#   docker build -f infra/Dockerfile -t freedomscan/server .
#
# infra/Dockerfile.dockerignore keeps node_modules, build output and .git out of the context.

ARG NODE_VERSION=24

# --- build: install the server's workspace deps and bundle it into one file ------------------
FROM node:${NODE_VERSION}-slim AS build
ARG PNPM_VERSION=12.18.0
RUN npm install -g "pnpm@${PNPM_VERSION}" && pnpm --version
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile --filter "@freedomscan/server..." \
 && pnpm --filter @freedomscan/server build

# --- runtime: Node + the bundle + fonts for non-Latin PDF text ---------------------------------
FROM node:${NODE_VERSION}-slim
# CJK + Cyrillic/Greek fonts so generated PDFs and watermarks work in every language
# (set INSTALL_FONTS=false for a ~100 MB smaller image; such text then fails with a clear 501).
ARG INSTALL_FONTS=true
RUN if [ "$INSTALL_FONTS" = "true" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends fonts-dejavu-core fonts-noto-cjk \
      && rm -rf /var/lib/apt/lists/*; \
    fi

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/data \
    PDF_FONT_FILES=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf,/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc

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
