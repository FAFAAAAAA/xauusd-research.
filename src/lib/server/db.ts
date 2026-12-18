/**
 * Minimal database abstraction. Production uses node-postgres against the
 * Supabase connection string (server-only). Tests inject another executor that
 * talks to a real PostgreSQL via psql, so the SAME SQL is exercised.
 *
 * Convention: every statement either is a SELECT or ends with RETURNING,
 * and numeric columns are cast to float8 in SELECT lists.
 */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Optional transaction helper (implemented by the pg pool; absent on simple mock executors). */
  tx?<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
let pool: Db | null = null;

export async function getDb(): Promise<Db> {
  if (pool) return pool;
  const url = buildDatabaseUrl(process.env.DATABASE_URL, process.env.DATABASE_PASSWORD);
  if (!url) throw new ConfigError('DATABASE_URL belum diatur. Lihat README → Supabase.');
  const mod: any = await import('pg');
  const Pool = (mod.default ?? mod).Pool;
  const p = new Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX ?? 3),
    ssl: url.includes('localhost') || url.includes('127.0.0.1') ? undefined : { rejectUnauthorized: false },
    idleTimeoutMillis: 60_000,   // keep warm connections between page loads (new TLS connections are the slow part)
    connectionTimeoutMillis: 8_000,
  });
  pool = {
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await p.query(sql, params as unknown[]);
      return r.rows as T[];
    },
    async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      const client = await p.connect();
      const txDb: Db = {
        async query<R>(sql: string, params: unknown[] = []) {
          const r = await client.query(sql, params as unknown[]);
          return r.rows as R[];
        },
      };
      try {
        await client.query('BEGIN');
        const res = await fn(txDb);
        await client.query('COMMIT');
        return res;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
  };
  return pool;
}

/**
 * Accepts the Supabase URL exactly as copied (with "[YOUR-PASSWORD]") plus a separate
 * DATABASE_PASSWORD, so nobody has to hand-edit or percent-encode the URL.
 */
export function buildDatabaseUrl(rawUrl: string | undefined, password: string | undefined): string | null {
  const raw = rawUrl?.trim().replace(/^["']|["']$/g, '');
  if (!raw) return null;
  const pw = password?.trim();
  if (!pw) return raw;
  const enc = encodeURIComponent(pw);
  if (raw.includes('[YOUR-PASSWORD]')) return raw.replace('[YOUR-PASSWORD]', enc);
  // Replace whatever password is present (or insert one) in postgresql://user[:pass]@host
  return raw.replace(/^(postgres(?:ql)?:\/\/)([^:@/]+)(?::[^@]*)?@/, `$1$2:${enc}@`);
}

/** For tests only. */
export function setDb(db: Db | null) { pool = db; }

export class ConfigError extends Error {}
export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

// ---- value normalizers (pg returns Date/strings; JSON executors return ISO/numbers) ----
export function toMs(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : null;
}
export function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
export function iso(ms: number | null | undefined): string | null {
  return ms == null ? null : new Date(ms).toISOString();
}
