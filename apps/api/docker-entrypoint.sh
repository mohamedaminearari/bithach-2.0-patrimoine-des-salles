#!/bin/sh
set -e

echo "[r13-api] applying database migrations…"
npx tsx ../../database/migrate.ts

if [ "${SEED_DEMO_DATA:-false}" = "true" ] && [ "${NODE_ENV}" != "production" ]; then
  echo "[r13-api] seeding demo data (only if the database is empty)…"
  npx tsx ../../database/seeds/index.ts
fi

echo "[r13-api] starting API on port ${PORT:-4000}"
exec npx tsx src/server.ts
