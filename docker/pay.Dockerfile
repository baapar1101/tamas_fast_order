# syntax=docker/dockerfile:1.7
#
# Tamas Pay (wallet, credit, installments and payments), served by nginx,
# which forwards /api and /uploads to the same API as the shop. Build from the
# repository root:
#   docker build -f docker/pay.Dockerfile -t tamas-pay .
# API_UPSTREAM (default api:3001) is the API's address inside the network.
# The site's public address is configured on the API (PAY_SITE_URL), not here.

ARG NODE_IMAGE=node:24-bookworm-slim
ARG NGINX_IMAGE=nginx:1.27-alpine

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts/fix-perms.js scripts/fix-perms.js
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/pay/package.json apps/pay/
COPY payment/package.json payment/
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
# Tamas Pay reuses the shop's API client, credit dashboard and checkout (@web).
COPY apps/web apps/web
COPY apps/pay apps/pay
RUN npm run build -w @tamas/shared && npm run build -w @tamas/pay

FROM ${NGINX_IMAGE} AS pay
ENV API_UPSTREAM=api:3001
COPY docker/pay-nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/apps/pay/dist /usr/share/nginx/html
EXPOSE 80
