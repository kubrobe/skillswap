// SkillSwap web server (Express + PostgreSQL).
import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUser, authRoutes } from './src/auth.js';
import { apiRoutes } from './src/api.js';
import { mobileRoutes } from './src/mobile.js';
import { roomRoutes } from './src/rooms.js';
import { telegramRoutes, startTelegram } from './src/telegram.js';
import { googleRoutes } from './src/google.js';
import { telegramLoginRoutes } from './src/telegram-login.js';
import { applyMigrations } from './src/migrations.js';
import { HttpError } from './src/validate.js';
import { serviceWorkerScript } from './src/sw.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');   // do not advertise the framework   // behind Render's proxy, so secure cookies and client info work
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Basic browser security headers
app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    // Browsers always use HTTPS for this site from now on (only sent on the live site, which is HTTPS)
    ...(process.env.NODE_ENV === 'production' ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    'X-Frame-Options': 'DENY',
    // Google's sign-in button needs the page's origin in the Referer header (no full URLs are sent)
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // Our own files only, plus exactly what Google's sign-in button needs (its script, frame and styles)
    'Content-Security-Policy': [
      "default-src 'self'",
      "img-src 'self' data: https://lh3.googleusercontent.com",
      "script-src 'self' https://accounts.google.com/gsi/client",
      "frame-src https://accounts.google.com/gsi/",
      "connect-src 'self' https://accounts.google.com/gsi/",
      "style-src 'self' https://accounts.google.com/gsi/style",
      "frame-ancestors 'none'",
    ].join('; '),
  });
  next();
});

// gzip for pages, CSS, JS and JSON (about 4x smaller over a phone network).
// Never for the live event stream: compression would hold the events back until a buffer fills.
app.use(compression({
  filter: (req, res) => !String(res.getHeader('Content-Type') || '').includes('text/event-stream') && compression.filter(req, res),
}));

// The service worker (keeps pages, CSS, JS and fonts on the phone). Always re-checked, so deploys reach phones.
app.get('/sw.js', (_req, res) => {
  res.set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
  res.send(serviceWorkerScript());
});

// Search engines: public pages only (the app pages need a login anyway). Built from the address that was
// asked for, so it is right on onrender.com and on your own domain.
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${req.protocol}://${req.get('host')}/sitemap.xml\n`);
});
app.get('/sitemap.xml', (req, res) => {
  const site = `${req.protocol}://${req.get('host')}`;
  const urls = ['/', '/signup', '/login'].map((p) => `  <url><loc>${site}${p}</loc></url>`).join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
});

// Static files FIRST: pages, CSS, JS, fonts and icons do not need to know who is logged in, so they are
// sent without the session lookup in the database (one database round trip saved on every file).
const ONE_YEAR = 365 * 24 * 3600;
app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  setHeaders(res, file) {
    if (/\.(woff2|svg|png|jpg)$/.test(file)) res.set('Cache-Control', `public, max-age=${ONE_YEAR}, immutable`);   // fonts and icons never change
    else if (/\.(css|js)$/.test(file)) res.set('Cache-Control', 'public, max-age=600, stale-while-revalidate=86400');  // fresh within 10 minutes of a deploy
    else res.set('Cache-Control', 'no-cache');                                                                    // HTML: always ask (cheap 304)
  },
}));

// The server starts answering at once (pages, CSS and JS need no database). API requests that arrive while
// the database is still being updated wait for that update to finish (see the bottom of this file).
let dbReady = Promise.resolve();
app.use('/api', (_req, _res, next) => { dbReady.then(() => next()); });

app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());
app.use(loadUser);                        // sets req.user when logged in

// Express 4 does not catch errors thrown in async routes by itself; this wrapper does.
for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
  const original = app[method].bind(app);
  app[method] = (route, ...handlers) =>
    typeof route === 'string' && handlers.length
      ? original(route, ...handlers.map((h) => (req, res, next) => Promise.resolve(h(req, res, next)).catch(next)))
      : original(route, ...handlers);
}

authRoutes(app);
googleRoutes(app);     // Sign in with Google: website + Android app (public routes)
telegramRoutes(app);   // Telegram calls this webhook (booking alerts, reminders, /next)
telegramLoginRoutes(app);   // "Continue with Telegram": website + Android app (public routes)
mobileRoutes(app);     // JSON API used by the Android app (before apiRoutes, which requires a login for all of /api)
roomRoutes(app);       // native video lessons in the app: rooms + WebRTC signalling (src/rooms.js)
apiRoutes(app);

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));
// Unknown page: a friendly 404 page instead of a blank error
app.use((req, res, next) => (req.method === 'GET' && req.accepts('html')
  ? res.status(404).sendFile(path.join(__dirname, 'public', '404.html'))
  : next()));

// One place that turns errors into JSON answers
app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
  // PostgreSQL refusing a value (number out of range, bad text, wrong type): the request was wrong, not the server
  if (['22003', '22021', '22P02', '22007', '22008'].includes(err.code)) return res.status(400).json({ error: 'Invalid input' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side' });
});

const PORT = process.env.PORT || 3000;
if (process.env.NODE_ENV !== 'test') {
  // If the database update fails, the server still runs and logs why.
  // Listen first: after Render wakes the server up, the page itself shows while the database update runs.
  dbReady = applyMigrations()
    .then(() => console.log('Database schema up to date'))
    .catch((e) => console.error('Database update failed:', e.message));
  app.listen(PORT, () => console.log(`SkillSwap running on http://localhost:${PORT}`));
  dbReady.then(() => startTelegram());
}
export default app;
