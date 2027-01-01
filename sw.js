// =============================================================================
// COLLICO BOSQUE ABIERTO — Service Worker
// 
// OBJETIVO: garantizar que el mapa funcione SIN SEÑAL en el Tótem y dentro
// del parque. Se cachean:
//   • Los archivos HTML/JS/CSS del proyecto (app shell)
//   • ~455 tiles ESRI World Imagery del bounding box del parque (zoom 13-17)
//     Total: ~6.7 MB — cabe holgado en la cuota iOS (~50 MB)
// 
// ESTRATEGIA:
//   • Páginas y código: red primero, copia guardada si no hay señal
//   • Voces, fuentes y motor de mapa: copia guardada primero
//   • Tiles de mapa y relieve: copia guardada primero
//   • Firebase / Apps Script / Analytics: no se interceptan
// 
// LIMITACIONES iOS:
//   • iOS borra cache tras ~7 días de inactividad → se re-cachea al volver
//   • iOS no permite background sync → cache solo se actualiza con la app abierta
// =============================================================================

const CACHE_VERSION   = 'cba-v26';
const APP_CACHE       = `${CACHE_VERSION}-app`;
// Sin versión: publicar una mejora no debe borrar el mapa ya descargado
const TILES_CACHE     = 'cba-tiles';

// App shell — archivos críticos para que la app cargue offline
const APP_SHELL = [
  './',
  './index.html',
  './landing.html',
  './registro.html',
  './mapa.html',
  './assets/config.js',
  './assets/senderos.js',
  './assets/iconos.js',
  './assets/visita.js',
  './assets/bosque.jpg',
  './assets/cc.js',
  './assets/offline.js',
  './assets/sesion.js',
  './assets/mapa.js',
  './assets/mapa.css',
  './assets/fuentes.css',
  './assets/devnav.js',
  './assets/vendor/maplibre-gl.js',
  './assets/vendor/maplibre-gl.css',
  './assets/fonts/DMSans.woff2',
  './assets/fonts/InstrumentSerif-Italic.woff2',
  './assets/fonts/InstrumentSerif.woff2',
  './assets/voz/androides_fin.mp3',
  './assets/voz/androides_inicio.mp3',
  './assets/voz/area_bifurcacion_cascada.mp3',
  './assets/voz/area_pata_de_gallo.mp3',
  './assets/voz/bienvenida.mp3',
  './assets/voz/budicali_fin.mp3',
  './assets/voz/budicali_inicio.mp3',
  './assets/voz/camino_principal_fin.mp3',
  './assets/voz/camino_principal_inicio.mp3',
  './assets/voz/cascada_fin.mp3',
  './assets/voz/cascada_inicio.mp3',
  './assets/voz/collico1_fin.mp3',
  './assets/voz/collico1_inicio.mp3',
  './assets/voz/conejo_fin.mp3',
  './assets/voz/conejo_inicio.mp3',
  './assets/voz/el_muro_fin.mp3',
  './assets/voz/el_muro_inicio.mp3',
  './assets/voz/lalo_cura_fin.mp3',
  './assets/voz/lalo_cura_inicio.mp3',
  './assets/voz/los_helechos_fin.mp3',
  './assets/voz/los_helechos_inicio.mp3',
  './assets/voz/mirador_kunstmann_fin.mp3',
  './assets/voz/mirador_kunstmann_inicio.mp3',
  './assets/voz/mirador_puma_fin.mp3',
  './assets/voz/mirador_puma_inicio.mp3',
  './assets/voz/spot_23_fin.mp3',
  './assets/voz/spot_23_inicio.mp3',
  './assets/voz/suaveton_fin.mp3',
  './assets/voz/suaveton_inicio.mp3',
  './assets/voz/suavetona_lex_one_fin.mp3',
  './assets/voz/suavetona_lex_one_inicio.mp3',
  './assets/voz/vietnam_fin.mp3',
  './assets/voz/vietnam_inicio.mp3'
];

// Dominios de tiles que se cachean (ESRI + OSM)
const TILE_DOMAINS = [
  'server.arcgisonline.com',
  'tile.openstreetmap.org',
  's3.amazonaws.com'
];

// Dominios que NUNCA se cachean (data dinámica)
const NO_CACHE_DOMAINS = [
  'firebaseio.com',
  'googleapis.com',     // gstatic firebase + apps script
  'script.google.com',
  'googleusercontent.com'
];


// ─────────────────────────────────────────────────────────────────────────────
// INSTALL — Pre-cachear el app shell
// ─────────────────────────────────────────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then(cache => cache.addAll(APP_SHELL.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
      .catch(err => {
        // No bloquear instalación si algún recurso falla (ej. CDN caído)
        console.warn('[SW] install partial:', err);
        return self.skipWaiting();
      })
  );
});


// ─────────────────────────────────────────────────────────────────────────────
// ACTIVATE — Limpiar caches antiguos
// ─────────────────────────────────────────────────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(k => k !== APP_CACHE && k !== TILES_CACHE)
          .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});


// ─────────────────────────────────────────────────────────────────────────────
// FETCH — Estrategia híbrida
// ─────────────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 1. Dominios bloqueados: pasan directo sin intercepción
  if (NO_CACHE_DOMAINS.some(d => url.hostname.includes(d))) {
    return;
  }

  // 2. Tiles de mapa: cache-first
  if (TILE_DOMAINS.some(d => url.hostname === d)) {
    event.respondWith(cacheFirst(req, TILES_CACHE));
    return;
  }

  // 3. Archivos propios: red primero, para que cada mejora llegue al abrir la app
  if (url.origin === self.location.origin) {
    const fijo = /\/assets\/(voz|fonts|vendor)\//.test(url.pathname);
    event.respondWith(fijo ? cacheFirst(req, APP_CACHE) : redPrimero(req));
    return;
  }

  // 4. Librerías externas con versión fija (Firebase)
  if (url.hostname === 'www.gstatic.com') {
    event.respondWith(cacheFirst(req, APP_CACHE));
    return;
  }


});

async function cacheFirst(req, cacheName) {
  try {
    const cache  = await caches.open(cacheName);
    const cached = await cache.match(req);
    if (cached) return cached;
    const fresh  = await fetch(req);
    if (fresh && fresh.status === 200) {
      cache.put(req, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (e) {
    // Sin red y sin cache → respuesta vacía (no rompe la app)
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

// Con señal débil no espera más de 3 segundos antes de usar la copia guardada
async function redPrimero(req) {
  const cache = await caches.open(APP_CACHE);
  const red = fetch(req).then(r => {
    if (r.ok) cache.put(req, r.clone()).catch(() => {});
    return r;
  });
  red.catch(() => {});
  const guardado = await cache.match(req, { ignoreSearch: true });
  if (!guardado) return red.catch(() => new Response('', { status: 504, statusText: 'Offline' }));
  const limite = new Promise(ok => setTimeout(() => ok(guardado), 3000));
  return Promise.race([red.catch(() => guardado), limite]);
}


// ─────────────────────────────────────────────────────────────────────────────
// MESSAGE — Pre-cache de tiles del bbox del parque
// 
// El cliente (offline.js) envía un mensaje con la lista de URLs de tiles
// a pre-cachear cuando entra al mapa. El SW las descarga en background
// y reporta progreso de vuelta al cliente.
// ─────────────────────────────────────────────────────────────────────────────
self.addEventListener('message', event => {
  const { type, urls } = event.data || {};

  if (type === 'PRECACHE_TILES' && Array.isArray(urls)) {
    event.waitUntil(precacheTiles(urls, event.source));
  }
});

async function precacheTiles(urls, source) {
  const cache = await caches.open(TILES_CACHE);
  let done = 0, ok = 0, fail = 0;

  // Concurrencia limitada para no saturar la red ni la batería
  const BATCH = 6;
  for (let i = 0; i < urls.length; i += BATCH) {
    const batch = urls.slice(i, i + BATCH);
    await Promise.all(batch.map(async (url) => {
      try {
        // Si ya está en cache, no re-descargar
        const cached = await cache.match(url);
        if (cached) { ok++; done++; return; }

        const resp = await fetch(url, { mode: 'cors' });
        if (resp.ok) {
          await cache.put(url, resp.clone());
          ok++;
        } else {
          fail++;
        }
      } catch (e) {
        fail++;
      }
      done++;
      // Notificar progreso al cliente cada N
      if (source && done % 10 === 0) {
        source.postMessage({ type: 'PRECACHE_PROGRESS', done, total: urls.length, ok, fail });
      }
    }));
  }

  // Notificar fin
  if (source) {
    source.postMessage({
      type: 'PRECACHE_DONE',
      done, total: urls.length, ok, fail,
      timestamp: Date.now()
    });
  }
}
