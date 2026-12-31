import pg from 'pg';
import { INVENTORY } from '../src/data/inventory.js';

type Row = Record<string, unknown>;
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
  exec(sql: string): Promise<unknown>;
}

/** Shown to staff when the site has been deployed without its settings. */
export class SetupError extends Error {}

async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 3 });
    // An idle connection dropped by the database must not crash the function.
    pool.on('error', (err) => console.error('Idle database connection failed', err));
    return { query: (sql, params) => pool.query(sql, params), exec: (sql) => pool.query(sql) };
  }
  if (process.env.PSR_LOCAL_DB) {
    // Local development only: a real Postgres in a folder, so no setup is needed.
    const { PGlite } = await import('@electric-sql/pglite');
    const lite = await PGlite.create(process.env.PSR_LOCAL_DB);
    return { query: (sql, params) => lite.query<Row>(sql, params), exec: (sql) => lite.exec(sql) };
  }
  throw new SetupError('No database is connected to the site yet (DATABASE_URL is missing).');
}

async function prepare(): Promise<Db> {
  const db = await connect();
  // Sent as one message, so it is one transaction. The lock stops two cold starts racing.
  await db.exec(`
    SELECT pg_advisory_xact_lock(70474);
    CREATE TABLE IF NOT EXISTS products (
      sku text PRIMARY KEY,
      stock integer NOT NULL CHECK (stock >= 0),
      details jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS product_images (
      sku text NOT NULL REFERENCES products (sku) ON DELETE CASCADE,
      position integer NOT NULL,
      jpeg bytea NOT NULL,
      PRIMARY KEY (sku, position)
    );
  `);
  // First run: start from the catalogue that ships with the site.
  await db.query(
    `INSERT INTO products (sku, stock, details, updated_at)
     SELECT item->>'sku', (item->>'currentStock')::integer, item, (item->>'lastUpdatedDate')::timestamptz
     FROM jsonb_array_elements($1::jsonb) AS item
     WHERE NOT EXISTS (SELECT 1 FROM products)
     ON CONFLICT DO NOTHING`,
    [JSON.stringify(INVENTORY)]
  );
  return db;
}

let ready: Promise<Db> | undefined;
export function getDb(): Promise<Db> {
  ready ??= prepare().catch((err) => {
    ready = undefined; // try again on the next request
    throw err;
  });
  return ready;
}
