FROM oven/bun:1.4.5 AS bun
FROM node:24.24.0-bookworm-slim AS base
WORKDIR /app
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
FROM base AS deps
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
FROM base AS compiler
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git curl libdigest-sha-perl build-essential clang-16
COPY engine engine
RUN BLOOD_CC=/usr/bin/clang-16 ./engine/build.sh

FROM compiler AS tempo
RUN BLOOD_CC=/usr/bin/clang-16 ./engine/build-tempo.sh

FROM debian:bookworm-slim AS engine
RUN apt-get update && apt-get install -y --no-install-recommends socat && rm -rf /var/lib/apt/lists/* && mkdir -p /run/yomu && chown 1000 /run/yomu
COPY --from=compiler /app/.local/yomu-engine /usr/local/bin/runner
USER 1000
CMD ["socat","UNIX-LISTEN:/run/yomu/engine,unlink-early,fork,max-children=4,mode=0600","EXEC:timeout 7 /usr/local/bin/runner"]

FROM mcr.microsoft.com/playwright:v1.66.1-noble AS browser
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
RUN mkdir -p /run/yomu && chown 1000 /run/yomu
COPY services/render ./services/render
COPY package.json ./
USER 1000
CMD ["node","services/render/browser.ts","listen"]

FROM base AS host
RUN apt-get update && apt-get install -y --no-install-recommends python3 socat ca-certificates age && rm -rf /var/lib/apt/lists/* && mkdir -p /data /run/yomu && chown 1000 /data /run/yomu
COPY services/host/youtube.py services/host/youtube.py
RUN python3 -I services/host/youtube.py --install
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY services ./services
COPY packages ./packages
COPY db ./db
COPY delivery ./delivery
COPY --from=tempo /app/.local/chibitempo /app/.local/chibitempo
USER 1000
ENV NODE_ENV=production ENGINE_SOCKET=/run/yomu/engine YOMU_BIND=0.0.0.0 YOMU_DB=/data/yomu.sqlite
CMD ["node","services/host/main.ts"]

FROM base AS web-build
COPY packages packages
WORKDIR /app/apps/web
COPY apps/web/bun.lock apps/web/package.json ./
RUN bun install --frozen-lockfile
COPY apps/web .
RUN bun run build
FROM node:24.24.0-bookworm-slim AS web
WORKDIR /app
COPY --from=web-build /app/apps/web/.output .output
USER 1000
CMD ["node",".output/server/index.mjs"]
