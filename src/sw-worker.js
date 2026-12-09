/* SkillSwap service worker. This file runs IN THE BROWSER, not in Node.
   The server (src/sw.js) puts two constants in front of it and serves the result at /sw.js:
     VERSION  a fingerprint of all website files: it changes with every deploy that changes a file
     FILES    [address, file] pairs to keep on the phone, e.g. ['/dashboard', '/dashboard.html']

   What it does: pages, CSS, JavaScript and fonts are kept on the phone, so moving between pages needs no
   network at all and only the data (/api/...) is downloaded. API answers are never stored here.
   After a deploy the browser sees a new /sw.js, downloads the new files in the background and switches
   to them; the old copy is deleted. */
const CACHE = `skillswap-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 'no-cache' asks the server again, so we never copy an old file from the browser's normal cache
    // 4 files at a time, so a page that is open meanwhile keeps most of the connection for itself
    const queue = [...FILES];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [address, file] = next;
        const res = await fetch(file, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`${file}: ${res.status}`);   // all files or none: a broken version is never used
        await cache.put(address, res);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('skillswap-') && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;   // data always from the server
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // "/member?id=4" uses the stored "/member" page; the page's script reads the ?id= itself
    const hit = await cache.match(url.pathname, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && /\.woff2$/.test(url.pathname)) cache.put(url.pathname, res.clone());   // extra fonts (Cyrillic...) when first needed
    return res;
  })());
});
