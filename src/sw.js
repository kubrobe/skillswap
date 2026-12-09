// Builds /sw.js (the service worker) when the server starts: the browser code from src/sw-worker.js plus
// the list of website files and a fingerprint (VERSION) of their content. A deploy that changes any file
// changes the fingerprint, so phones download the new files once and then use them.
// Emergency switch: set SW_DISABLED=1 on Render and every phone removes the service worker and its copies.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');

// Kept on the phone: every page, the CSS, all JavaScript, the icon and the Latin fonts.
// The bigger extra fonts (Cyrillic, Latin Extended) are stored the first time a page needs them.
const keep = (file) => /\.(html|css|js|svg)$/.test(file) || /^fonts\/(inter-latin-wght|poppins-latin-\d+)-normal\.woff2$/.test(file);

function list(dir, base = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? list(path.join(dir, d.name), `${base}${d.name}/`) : [`${base}${d.name}`]);
}

const KILL = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('skillswap-')) await caches.delete(k);
  await self.registration.unregister();
})()));`;

let built = null;
export function serviceWorkerScript() {
  if (process.env.SW_DISABLED === '1') return KILL;
  if (built) return built;
  const files = list(pub).filter(keep).filter((f) => f !== '404.html').sort();
  const hash = crypto.createHash('sha256');
  const worker = fs.readFileSync(path.join(root, 'src', 'sw-worker.js'), 'utf8');
  hash.update(worker);
  for (const f of files) hash.update(f).update(fs.readFileSync(path.join(pub, f)));
  // Pages are stored under their clean address ("/dashboard"), which is the address people open
  const pairs = files.map((f) => {
    if (f === 'index.html') return ['/', '/'];
    if (f.endsWith('.html')) return [`/${f.slice(0, -5)}`, `/${f}`];
    return [`/${f}`, `/${f}`];
  });
  built = `const VERSION = ${JSON.stringify(hash.digest('hex').slice(0, 12))};\nconst FILES = ${JSON.stringify(pairs)};\n${worker}`;
  return built;
}
