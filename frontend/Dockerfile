# syntax=docker/dockerfile:1
# Build context is the repository root (see docker-compose.prod.yml).
FROM node:24.15-alpine AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ .
RUN npm run build

# Caddy serves the SPA, proxies /api, /ws and /media to Django, and gets HTTPS certificates.
FROM caddy:2.10-alpine AS web
COPY --from=build /app/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
