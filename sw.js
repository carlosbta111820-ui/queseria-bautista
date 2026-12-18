const CACHE_NAME = 'queseria-bautista-v2.6';
const CORE_ASSETS = ['./', './index.html', './manifest.json', './icon.svg'];
const EXTERNAL_ASSETS = [
  'https://cdn.tailwindcss.com',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
  'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap'
];
const TRUSTED_CDN_HOSTS = [
  'cdn.tailwindcss.com',
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

async function cacheAsset(cache, url, isExternal) {
  try {
    const req = new Request(url, {
      mode: isExternal ? 'no-cors' : 'same-origin',
      cache: 'reload',
      redirect: 'follow'
    });
    const res = await fetch(req);
    if (res && (res.ok || res.type === 'opaque')) {
      await cache.put(new Request(url), res.clone());
      return true;
    }
  } catch (e) {
    // Si falla un recurso externo, continúa sin romper la instalación
  }
  return false;
}

async function warmAllCaches() {
  const cache = await caches.open(CACHE_NAME);
  let coreOk = false;
  let totalOk = 0;

  for (const url of CORE_ASSETS) {
    const ok = await cacheAsset(cache, url, false);
    if (ok) {
      totalOk += 1;
      if (url === './index.html') coreOk = true;
    }
  }
  for (const url of EXTERNAL_ASSETS) {
    const ok = await cacheAsset(cache, url, true);
    if (ok) totalOk += 1;
  }

  const keys = await cache.keys();
  return { ok: coreOk, totalKeys: keys.length, warmed: totalOk, at: new Date().toISOString() };
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    warmAllCaches().then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names
          .filter((n) => n.startsWith('queseria-bautista') && n !== CACHE_NAME)
          .map((n) => caches.delete(n))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CACHE_NOW') {
    event.waitUntil(
      warmAllCaches().then(async (result) => {
        const msg = Object.assign({ type: 'CACHE_DONE' }, result);
        if (event.source && event.source.postMessage) {
          event.source.postMessage(msg);
        }
        const clients = await self.clients.matchAll({ includeUncontrolled: false });
        clients.forEach((c) => c.postMessage(msg));
      })
    );
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let parsed;
  try {
    parsed = new URL(req.url);
  } catch (e) {
    return;
  }

  // NUNCA cachear las llamadas a Google Sheets / Apps Script
  if (
    parsed.hostname.includes('script.google.com') ||
    parsed.hostname.includes('script.googleusercontent.com')
  ) {
    return;
  }

  const isSameOrigin = parsed.origin === self.location.origin;
  const isTrustedCdn = TRUSTED_CDN_HOSTS.some((h) => parsed.hostname === h || parsed.hostname.endsWith('.' + h));
  if (!isSameOrigin && !isTrustedCdn) return;

  // Navegación principal: cache-first para abrir al instante en el rancho (0 o 1 barra de señal)
  if (req.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = (await cache.match('./index.html')) || (await cache.match('./'));
        const networkUpdate = fetch(req)
          .then((res) => {
            if (res && res.ok) cache.put('./index.html', res.clone());
            return res;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkUpdate);
          return cached;
        }
        return (await networkUpdate) || Response.error();
      })
    );
    return;
  }

  // Recursos estáticos y CDNs (Tailwind, Chart.js, Fuentes): cache-first + actualización en segundo plano
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            cache.put(req, res.clone());
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return (await networkFetch) || Response.error();
    })
  );
});