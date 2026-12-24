# syntax=docker/dockerfile:1

FROM node:22-alpine AS web-build
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM rust:1-bookworm AS server-build
WORKDIR /server
COPY server/Cargo.toml server/Cargo.lock ./
# Cache dependency compilation before copying the real sources.
RUN mkdir -p src \
    && printf 'fn main() {}\n' > src/main.rs \
    && printf '\n' > src/lib.rs \
    && cargo build --release --locked \
    && rm -rf src
COPY server/ ./
RUN touch src/main.rs src/lib.rs \
    && cargo build --release --locked

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 topaz \
    && useradd --uid 1000 --gid 1000 --create-home --home-dir /data --shell /usr/sbin/nologin topaz \
    && mkdir -p /app /vaults \
    && chown -R topaz:topaz /app /vaults /data
WORKDIR /app
COPY --from=server-build /server/target/release/topaz /app/topaz
COPY --from=web-build /web/dist /app/web
USER topaz
ENV TOPAZ_HOST=0.0.0.0 \
    TOPAZ_PORT=8080 \
    TOPAZ_VAULTS_DIR=/vaults \
    TOPAZ_DATA_DIR=/data \
    TOPAZ_STATIC_DIR=/app/web
EXPOSE 8080
VOLUME ["/vaults", "/data"]
CMD ["/app/topaz"]
