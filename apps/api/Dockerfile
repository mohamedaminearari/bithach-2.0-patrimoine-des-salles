# R13 API — Express + Socket.IO (TypeScript executed with tsx).
# Build context: repository root (see docker-compose.yml).
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=development \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

# Install only the workspaces the API needs (better layer caching).
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @r13/shared --workspace @r13/api --include-workspace-root --no-audit

COPY packages/shared packages/shared
COPY database database
COPY apps/api apps/api
RUN sed -i 's/\r$//' apps/api/docker-entrypoint.sh \
  && npm run build -w @r13/shared && mkdir -p /app/apps/api/storage && chown -R node:node /app/apps/api/storage

USER node
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=40s --retries=6 \
  CMD wget -qO- http://127.0.0.1:4000/health > /dev/null || exit 1

# Applies migrations, seeds demo data on an empty database (when SEED_DEMO_DATA=true), then starts the API.
ENTRYPOINT ["sh", "./docker-entrypoint.sh"]
