// Registration, login, logout and the "who is logged in?" middleware.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { query, withTransaction } from './db.js';
import { HttpError, cleanEmail, cleanPassword, cleanText, limit } from './validate.js';

const COOKIE = 'skillswap_session';
const SESSION_DAYS = 7;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Create a random token and store only its HASH in the DB. The raw token is given out once:
// the website keeps it in a cookie, the Android app keeps it and sends "Authorization: Bearer <token>".
export async function createSessionToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
  await query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)', [sha256(token), userId, expires]);
  return { token, expires };
}

// Every API call needs to know who is logged in. Asking the database each time costs a round trip to the
// hosted database on every request, so the answer is remembered for 30 seconds (in this server's memory).
// Logging out and changing your profile clear it at once.
const SESSION_CACHE_MS = 30_000;
const sessionCache = new Map();   // token hash -> { user, until }
const lookups = new Map();        // token hash -> the lookup that is running (shared by requests arriving together)
export function forgetUser(userId) {
  for (const [k, v] of sessionCache) if (v.user?.id === userId) sessionCache.delete(k);
}

export const deleteSession = (token) => {
  sessionCache.delete(sha256(token));
  return query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
};

export async function startSession(res, userId) {
  const { token, expires } = await createSessionToken(userId);
  res.cookie(COOKIE, token, {
    httpOnly: true,            // JavaScript in the page cannot read it (protects against XSS theft)
    sameSite: 'lax',           // not sent on cross-site POSTs (protects against CSRF)
    secure: process.env.NODE_ENV === 'production',
    expires,
  });
}

// Middleware: attaches req.user when the request carries a valid session token.
// Browsers send it in the cookie; the Android app sends it in the Authorization header.
export function sessionToken(req) {
  const header = req.get('authorization') || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim() || null;
  return req.cookies?.[COOKIE] || null;
}

export async function loadUser(req, _res, next) {
  try {
    const token = sessionToken(req);
    if (token) {
      const key = sha256(token);
      const hit = sessionCache.get(key);
      if (hit && hit.until > Date.now()) { req.user = hit.user ? { ...hit.user } : null; return next(); }
      if (!lookups.has(key)) {
        lookups.set(key, query(
          `SELECT u.id, u.email, p.display_name, p.city, p.bio, s.expires_at
             FROM sessions s JOIN users u ON u.id = s.user_id JOIN profiles p ON p.user_id = u.id
            WHERE s.token_hash = $1 AND s.expires_at > now()`, [key]).finally(() => lookups.delete(key)));
      }
      const r = await lookups.get(key);
      const row = r.rows[0];
      const user = row ? { id: row.id, email: row.email, display_name: row.display_name, city: row.city, bio: row.bio } : null;
      // Only valid sessions are remembered, and never past the moment they expire
      if (user) {
        if (sessionCache.size > 5000) sessionCache.clear();
        sessionCache.set(key, { user, until: Math.min(Date.now() + SESSION_CACHE_MS, new Date(row.expires_at).getTime()) });
      }
      req.user = user ? { ...user } : null;
    }
    next();
  } catch (e) { next(e); }
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please log in first'));
  next();
}

export function authRoutes(app) {
  app.post('/api/register', async (req, res) => {
    limit(`register:${req.ip}`, 5, 60 * 60_000);          // 5 new accounts per hour from one address
    const email = cleanEmail(req.body.email);
    const password = cleanPassword(req.body.password);
    const name = cleanText(req.body.display_name, { min: 2, max: 60, field: 'Name' });
    const hash = await bcrypt.hash(password, 10);
    try {
      // users row + profiles row must both exist or neither -> transaction
      const id = await withTransaction(async (db) => {
        const u = await db.query('INSERT INTO users (email, password_hash) VALUES ($1,$2) RETURNING id', [email, hash]);
        await db.query('INSERT INTO profiles (user_id, display_name) VALUES ($1,$2)', [u.rows[0].id, name]);
        return u.rows[0].id;
      });
      await startSession(res, id);
      res.status(201).json({ id, email, display_name: name });
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, 'That email is already registered');
      throw e;
    }
  });

  app.post('/api/login', async (req, res) => {
    const email = cleanEmail(req.body.email);
    // Password guessing: 10 tries per 15 minutes per address and per account
    limit(`login-ip:${req.ip}`, 10, 15 * 60_000);
    limit(`login:${email}`, 10, 15 * 60_000);
    const r = await query('SELECT id, password_hash FROM users WHERE email = $1', [email]);
    const ok = r.rows[0]?.password_hash && (await bcrypt.compare(String(req.body.password || ''), r.rows[0].password_hash));
    // Same message for "no such email" and "wrong password" so attackers learn nothing.
    if (!ok) throw new HttpError(401, 'Wrong email or password');
    await startSession(res, r.rows[0].id);
    res.json({ ok: true });
  });

  app.post('/api/logout', async (req, res) => {
    const token = sessionToken(req);
    if (token) await deleteSession(token);
    res.clearCookie(COOKIE);
    res.json({ ok: true });
  });

  app.get('/api/me', (req, res) => {
    if (!req.user) return res.json({ user: null });
    res.json({ user: req.user });
  });
}
