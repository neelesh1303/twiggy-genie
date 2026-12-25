import { readFile, mkdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { config } from './config.ts';

export interface Queryable {
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY, email text UNIQUE, password_hash text, name text NOT NULL,
  city text NOT NULL, address text NOT NULL, lat double precision NOT NULL, lng double precision NOT NULL,
  diet text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens text[] NOT NULL DEFAULT '{}', budget int CHECK (budget > 0),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tokens (
  hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('session','mcp','eval')), expires_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS tokens_user ON tokens(user_id);
CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL, description text NOT NULL,
  lat double precision NOT NULL, lng double precision NOT NULL, rating double precision NOT NULL,
  open_hours text NOT NULL, is_open boolean NOT NULL, price_band int NOT NULL);
CREATE INDEX IF NOT EXISTS restaurants_city ON restaurants(city);
CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants, name text NOT NULL,
  veg_type text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')), jain_friendly boolean NOT NULL,
  spice_level int NOT NULL, allergens text[] NOT NULL, price int NOT NULL CHECK (price > 0),
  prep_minutes int NOT NULL, rating double precision NOT NULL);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);
CREATE TABLE IF NOT EXISTS carts (
  user_id text PRIMARY KEY REFERENCES users ON DELETE CASCADE, restaurant_id text REFERENCES restaurants,
  avoid text[] NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS cart_items (
  user_id text NOT NULL REFERENCES carts ON DELETE CASCADE, dish_id text NOT NULL REFERENCES dishes,
  added_by text NOT NULL DEFAULT '', quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  PRIMARY KEY (user_id, dish_id, added_by));
CREATE TABLE IF NOT EXISTS confirmations (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE, cart_hash text NOT NULL,
  total int NOT NULL, stage int NOT NULL CHECK (stage IN (1,2)), reasons text[] NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants, confirmation_id text NOT NULL UNIQUE REFERENCES confirmations,
  status text NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  total int NOT NULL, address text NOT NULL, prep_minutes int NOT NULL, travel_minutes int NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);
CREATE TABLE IF NOT EXISTS order_items (
  order_id text NOT NULL REFERENCES orders ON DELETE CASCADE, dish_id text NOT NULL REFERENCES dishes,
  name text NOT NULL, price int NOT NULL, quantity int NOT NULL, PRIMARY KEY (order_id, dish_id));
CREATE TABLE IF NOT EXISTS order_events (
  order_id text NOT NULL REFERENCES orders ON DELETE CASCADE, status text NOT NULL, at timestamptz NOT NULL,
  PRIMARY KEY (order_id, status));
CREATE TABLE IF NOT EXISTS conversations (
  user_id text PRIMARY KEY REFERENCES users ON DELETE CASCADE, state jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS group_links (
  code text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE, expires_at timestamptz NOT NULL);
`;

async function openPglite(dir: string | null): Promise<Db> {
  if (dir) await mkdir(dir, { recursive: true });
  const lite = dir ? new PGlite(dir) : new PGlite();
  await lite.exec(SCHEMA);
  return {
    query: async (sql, params) => (await lite.query(sql, params)).rows as any,
    tx: (fn) => lite.transaction((t) => fn({ query: async (sql, p) => (await t.query(sql, p)).rows as any })) as any,
    close: () => lite.close(),
  };
}

async function openPostgres(url: string): Promise<Db> {
  const pool = new pg.Pool({ connectionString: url, max: config.pgPoolMax });
  await pool.query(SCHEMA);
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows as any,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: async (sql, p) => (await client.query(sql, p)).rows as any });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function seed(db: Db) {
  const [{ n }] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM dishes');
  if (n > 0) return;
  const load = (f: string) => readFile(new URL(`../data/${f}.json`, import.meta.url), 'utf8');
  const [restaurants, dishes] = await Promise.all([load('restaurants'), load('dishes')]);
  await db.tx(async (q) => {
    await q.query(
      `INSERT INTO restaurants SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
      id text, name text, city text, cuisine text, description text, lat double precision, lng double precision,
      rating double precision, open_hours text, is_open boolean, price_band int) ON CONFLICT DO NOTHING`,
      [restaurants],
    );
    await q.query(
      `INSERT INTO dishes
      SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
             ARRAY(SELECT jsonb_array_elements_text(allergens)), price, prep_minutes, rating
      FROM jsonb_to_recordset($1::jsonb) AS x(id text, restaurant_id text, name text, veg_type text,
        jain_friendly boolean, spice_level int, allergens jsonb, price int, prep_minutes int, rating double precision)
      ON CONFLICT DO NOTHING`,
      [dishes],
    );
  });
}

/** Opens Postgres when a URL is given, otherwise embedded Postgres with the same SQL. */
export async function openDb(opts: { url?: string | null; dir?: string | null }): Promise<Db> {
  const db = opts.url ? await openPostgres(opts.url) : await openPglite(opts.dir ?? null);
  await seed(db);
  return db;
}
