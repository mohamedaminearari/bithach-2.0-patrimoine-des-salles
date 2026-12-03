/**
 * Regenerates database/schema.sql — a single-file, read-only snapshot of the schema made by
 * concatenating the migrations. Migrations remain the source of truth.
 *   npm run db:schema
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dir = path.resolve(__dirname, 'migrations');
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

const header = `-- =============================================================================
-- R13 — schéma consolidé (généré par \`npm run db:schema\`, ne pas modifier à la main)
-- Source de vérité : database/migrations/*.sql
-- =============================================================================
`;

const body = files
  .map((f) => `\n-- >>> ${f}\n${readFileSync(path.join(dir, f), 'utf8').trim()}\n`)
  .join('');

writeFileSync(path.resolve(__dirname, 'schema.sql'), header + body);
console.log(`✓ database/schema.sql regenerated from ${files.length} migration(s)`);
