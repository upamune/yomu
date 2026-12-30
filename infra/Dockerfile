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

FROM base AS speech
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates build-essential cmake curl
RUN curl -fsSL --retry 3 https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v1.9.6 -o speech.tgz && \
    echo "7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445  speech.tgz" | sha256sum -c - && \
    tar xzf speech.tgz --strip-components=1 && \
    cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE=OFF -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF && \
    cmake --build build --target whisper-cli -j 2
RUN curl -fsSL --retry 3 https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin -o base.bin && \
    echo "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898  base.bin" | sha256sum -c -

FROM base AS host
RUN apt-get update && apt-get install -y --no-install-recommends python3 socat ca-certificates age ffmpeg libgomp1 && rm -rf /var/lib/apt/lists/* && mkdir -p /data /run/yomu && chown 1000 /data /run/yomu
COPY --from=speech /app/build/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=speech /app/base.bin /app/.local/base.bin
ENV YOMU_WHISPER_MODEL=/app/.local/base.bin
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
