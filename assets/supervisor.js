// Panel del equipo: posición de los visitantes. El permiso lo deciden las reglas de Firebase.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js';
import { getDatabase, ref, onValue } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js';

const $ = id => document.getElementById(id);
// Nombre propio: la sesión del equipo no se mezcla con la de visitante en el mismo teléfono
const app = initializeApp(FIREBASE_CONFIG, 'supervisor');
const auth = getAuth(app);
const db = getDatabase(app);

const ACTIVO = 5 * 60 * 1000;          // sin datos por más de 5 min = sin señal
const VISIBLE = 6 * 3600 * 1000;       // se muestra la última posición hasta 6 h

$('titulo').textContent = PARQUE_CONFIG.nombre;
$('lugar').textContent = PARQUE_CONFIG.programa + ' · ' + PARQUE_CONFIG.nombre;

const ancha = innerWidth >= 760;
const map = new maplibregl.Map({
  container: 'map', bounds: [PARQUE_CONFIG.bbox.sw, PARQUE_CONFIG.bbox.ne],
  fitBoundsOptions: { padding: ancha ? { top: 80, bottom: 40, left: 440, right: 60 } : { top: 90, bottom: innerHeight * .46, left: 24, right: 24 } },
  attributionControl: false,
  style: { version: 8, sources: { base: { type: 'raster', tiles: [TILES_CONFIG.satellite.url], tileSize: 256, maxzoom: 18 } }, layers: [{ id: 'base', type: 'raster', source: 'base' }] }
});
map.on('load', () => SENDEROS.forEach(s => {
  map.addSource(s.id, { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: s.coords } } });
  map.addLayer({ id: s.id, type: 'line', source: s.id, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': s.color, 'line-width': 3.5 } });
}));

const marcas = {};
let visitantes = {}, cortar = null;

const hace = ms => ms < 60000 ? 'ahora' : ms < 3600000 ? `hace ${Math.round(ms / 60000)} min` : `hace ${Math.floor(ms / 3600000)} h ${Math.round(ms % 3600000 / 60000)} min`;
function lugar(v) {
  let d = Infinity, s;
  SENDEROS.forEach(x => x.coords.forEach(c => { const m = haversine(v.lat, v.lng, c[1], c[0]); if (m < d) { d = m; s = x; } }));
  return d < 60 ? 'En ' + s.nombre : d < 1000 ? 'Cerca de ' + s.nombre : 'Fuera de los senderos';
}
const ir = v => map.flyTo({ center: [v.lng, v.lat], zoom: 16, duration: 700 });

// Los nombres los escriben los visitantes: siempre como texto, nunca como HTML
function pintar() {
  const ahora = Date.now();
  const lista = Object.entries(visitantes)
    .filter(([, v]) => typeof v?.ts === 'number' && ahora - v.ts < VISIBLE && Number.isFinite(v.lat) && Number.isFinite(v.lng))
    .sort((a, b) => b[1].ts - a[1].ts);
  const activos = lista.filter(([, v]) => ahora - v.ts < ACTIVO).length;
  $('cuenta').textContent = activos === 1 ? '1 visitante activo' : `${activos} visitantes activos`;

  const ids = new Set(lista.map(([id]) => id));
  Object.keys(marcas).forEach(id => { if (!ids.has(id)) { marcas[id].remove(); delete marcas[id]; } });

  const filas = lista.map(([id, v]) => {
    const perdida = ahora - v.ts >= ACTIVO;
    const nombre = String(v.nombre || 'Visitante');
    if (!marcas[id]) {
      const el = document.createElement('div');
      el.className = 'marca persona';
      el.innerHTML = `<div class="marca-in"><div class="marca-ic">${icono('user', 18, 2)}</div><div class="marca-lb"></div></div>`;
      el.querySelector('.marca-lb').textContent = nombre.split(' ')[0];
      el.addEventListener('click', () => visitantes[id] && ir(visitantes[id]));
      marcas[id] = new maplibregl.Marker({ element: el }).setLngLat([v.lng, v.lat]).addTo(map);
    }
    marcas[id].setLngLat([v.lng, v.lat]).getElement().classList.toggle('perdida', perdida);

    const b = document.createElement('button');
    b.className = 'fila';
    b.innerHTML = `<span class="punto${perdida ? ' perdida' : ''}"></span><span class="fila-txt"><strong></strong><span></span></span>${icono('chevron-right', 20)}`;
    b.querySelector('strong').textContent = nombre;
    b.querySelector('.fila-txt span').textContent = `${lugar(v)} · ${perdida ? 'última señal ' : ''}${hace(ahora - v.ts)}`;
    b.onclick = () => ir(v);
    return b;
  });
  if (filas.length) $('lista').replaceChildren(...filas);
  else $('lista').innerHTML = '<p class="vacio">Nadie ha compartido su ubicación en las últimas 6 horas.</p>';
}
setInterval(() => { if (cortar) pintar(); }, 30000);

onAuthStateChanged(auth, usuario => {
  if (cortar) { cortar(); cortar = null; }
  visitantes = {};
  pintar();
  $('entrada').classList.toggle('fuera', !!usuario);
  if (!usuario) return;
  $('conexion').textContent = 'Conectando…';
  cortar = onValue(ref(db, 'visitantes'), s => {
    visitantes = s.val() || {};
    $('conexion').textContent = 'En vivo';
    pintar();
  }, async () => {
    await signOut(auth);
    $('error').textContent = 'Esta cuenta no tiene permiso de supervisor.';
  });
});

const ERRORES = {
  'auth/network-request-failed': 'No hay conexión. Revisa tu señal.',
  'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos.',
  'auth/operation-not-allowed': 'Falta activar el ingreso con correo en Firebase.',
  'auth/configuration-not-found': 'Falta activar el ingreso con correo en Firebase.'
};
$('ingreso').onsubmit = async e => {
  e.preventDefault();
  $('error').textContent = '';
  $('entrar').disabled = true;
  try {
    await signInWithEmailAndPassword(auth, $('correo').value.trim(), $('clave').value);
    $('clave').value = '';
  } catch (err) { $('error').textContent = ERRORES[err.code] || 'Correo o clave incorrectos.'; }
  $('entrar').disabled = false;
};
$('salir').onclick = () => signOut(auth);
