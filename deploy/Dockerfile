# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS web
WORKDIR /src
COPY web/package*.json web/
RUN cd web && npm ci --no-audit --no-fund
COPY web/ web/
RUN cd web && npm run build

FROM golang:1.27-bookworm AS server
WORKDIR /src
COPY server/go.mod server/go.sum* server/
RUN cd server && go mod download
COPY server/ server/
COPY --from=web /src/web/dist /src/server/static
RUN cd server && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/hearth ./cmd/hearth

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tzdata && rm -rf /var/lib/apt/lists/* \
 && useradd -r -u 10001 -m -d /data hearth
WORKDIR /app
COPY --from=server /out/hearth /app/hearth
USER hearth
ENV HEARTH_ADDR=:8080 \
    HEARTH_DB=/data/hearth.db \
    HEARTH_DATA=/data/uploads \
    HEARTH_URL=http://localhost:8080
VOLUME ["/data"]
EXPOSE 8080
ENTRYPOINT ["/app/hearth"]
