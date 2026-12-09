// One shared connection pool for the whole app.
import pg from 'pg';
import { readFileSync } from 'node:fs';

// Hosted databases (Supabase, Render, Neon...) need an encrypted connection; a local one does not.
// Certificate checking stays ON. If your provider uses its own certificate authority, download its
// CA certificate and either put the PEM text into DB_SSL_CA, or put the file path into DB_SSL_CA_FILE.
const url = process.env.DATABASE_URL || 'postgres://skillswap:skillswap@localhost:5432/skillswap';
const isLocal = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
const ca = process.env.DB_SSL_CA_FILE ? readFileSync(process.env.DB_SSL_CA_FILE, 'utf8') : process.env.DB_SSL_CA;

export const pool = new pg.Pool({
  connectionString: url,
  ssl: isLocal ? false : (ca ? { ca } : true),
  // Opening a new encrypted connection to the hosted database costs several network round trips.
  // Keep idle connections for 5 minutes (instead of 10 seconds) so most requests reuse a warm one.
  max: 20,                       // /api/mobile/sync alone runs 12 queries at the same time
  idleTimeoutMillis: 5 * 60_000,
  keepAlive: true,
});
// A database that closes an idle connection must not crash the server: log it, the pool opens a new one.
pool.on('error', (err) => console.error('Idle database connection closed:', err.message));

// Run one query. ALWAYS pass user input in `params` ($1, $2...) - never glue it into the SQL text.
export const query = (text, params) => pool.query(text, params);

// Run several queries as ONE transaction: all succeed (COMMIT) or none do (ROLLBACK).
export async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
