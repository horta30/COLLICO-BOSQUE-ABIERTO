// Mapa del parque. Datos en senderos.js, ajustes en config.js, voz y geocercas en cc.js.
const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const num = n => String(n).replace('.', ',');
const largo = km => km < 1 ? Math.round(km * 1000) + ' m' : num(+km.toFixed(1)) + ' km';
const movil = () => innerWidth < 760;
const calmo = matchMedia('(prefers-reduced-motion: reduce)').matches;

const ACTIVIDADES = { ALL: 'Todos', TR: 'A pie', XC: 'Bici XC', DH: 'Downhill', RP: 'Ripio' };
const NIVELES = { 'Fácil': 1, 'Moderado': 2, 'Difícil': 3, 'Muy Difícil': 4 };
const ICONO_LUGAR = { Cumbre: 'mountain-snow', 'Mirador Kunstmann': 'binoculars', 'Mirador del Puma': 'binoculars', Cascada: 'droplets' };
const DESTINO_LUGAR = { Cumbre: 'cumbre', 'Mirador Kunstmann': 'mirador_kunstmann', 'Mirador del Puma': 'mirador_del_puma', Cascada: 'cascada' };
const RIPIO = 'camino_principal';
const CAPAS = {
  satellite: ['satellite', 'Satélite', 'Disponible sin señal'],
  topo: ['mountain', 'Topográfico', 'Curvas de nivel. Necesita señal'],
  streets: ['map', 'Calles', 'Caminos y accesos. Necesita señal']
};

const E = {
  filtro: 'ALL', capa: 'satellite', hoja: null, ruta: null, tresD: false,
  pos: null, watch: null, marcador: null, seguir: false, gpsError: null,
  descarga: null
};

// ───────── Mapa ─────────
const nitido = devicePixelRatio > 1;
const fuentes = {}, capas = [];
Object.keys(CAPAS).forEach(k => {
  // En pantallas de alta densidad se pide un nivel más de detalle
  fuentes[k] = { type: 'raster', tiles: [TILES_CONFIG[k].url], maxzoom: k === 'topo' ? 16 : 18, tileSize: nitido && k === 'satellite' ? 128 : 256 };
  capas.push({ id: 'base-' + k, type: 'raster', source: k, layout: { visibility: k === E.capa ? 'visible' : 'none' } });
});
fuentes.relieve = { type: 'raster-dem', tiles: [RELIEVE_CONFIG.url], encoding: 'terrarium', tileSize: 256, minzoom: RELIEVE_CONFIG.zoom_min, maxzoom: RELIEVE_CONFIG.zoom_max };


const map = new maplibregl.Map({
  container: 'map', style: { version: 8, sources: fuentes, layers: capas },
  center: PARQUE_CONFIG.centro, zoom: PARQUE_CONFIG.zoom_mobile, bearing: PARQUE_CONFIG.bearing_inicial, pitch: PARQUE_CONFIG.pitch_inicial,
  minZoom: 11, maxZoom: 18.5, maxPitch: 75, attributionControl: false
});

// El parque completo, en cualquier tamaño de pantalla
function verParque(duration = 800) {
  const padding = movil() ? { top: 105, bottom: 110, left: 30, right: 45 } : { top: 90, bottom: 110, left: 60, right: 100 };
  const todo = SENDEROS.flatMap(s => s.coords);
  map.easeTo({ ...camara(todo, padding, PARQUE_CONFIG.bearing_inicial), bearing: PARQUE_CONFIG.bearing_inicial, pitch: E.tresD ? 62 : PARQUE_CONFIG.pitch_inicial, duration: calmo ? 0 : duration });
}

// Encuadre ajustado al mapa girado (fitBounds deja mucho margen cuando hay rotación)
function camara(coords, p, giro = map.getBearing()) {
  const a = giro * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  const pts = coords.map(c => { const q = maplibregl.MercatorCoordinate.fromLngLat(c); return [q.x * cos + q.y * sin, q.y * cos - q.x * sin]; });
  const rango = i => pts.reduce(([a, b], q) => [Math.min(a, q[i]), Math.max(b, q[i])], [Infinity, -Infinity]);
  const [x0, x1] = rango(0), [y0, y1] = rango(1);
  const ancho = innerWidth - p.left - p.right, alto = innerHeight - p.top - p.bottom;
  const escala = Math.min(ancho / (x1 - x0), alto / (y1 - y0));
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2;
  return {
    center: new maplibregl.MercatorCoordinate(x * cos - y * sin, x * sin + y * cos).toLngLat(),
    zoom: Math.min(16.5, Math.log2(escala / 512)), padding: p
  };
}
verParque(0);

const linea = coords => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
const redondeada = { 'line-join': 'round', 'line-cap': 'round' };
const ancho = f => ['interpolate', ['linear'], ['zoom'], 12, 2.5 * f, 15, 5 * f, 18, 9 * f];
const coordsDe = s => s.id === RIPIO ? RIPIO_ACCESO : s.coords;
const puntas = {}, tramos = {};

function marca({ clase = '', icono: ic, texto, coord, alTocar, ancla = 'center' }) {
  const el = document.createElement('div');
  el.className = 'marca ' + clase;
  el.innerHTML = `<div class="marca-in">${ic ? `<div class="marca-ic">${icono(ic, clase === 'cruce' ? 16 : 20, 2)}</div>` : ''}<div class="marca-lb">${texto}</div></div>`;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', texto);
  const abrir = e => { e.stopPropagation(); alTocar(); };
  el.addEventListener('click', abrir);
  el.addEventListener('keydown', e => { if (e.key === 'Enter') abrir(e); });
  new maplibregl.Marker({ element: el, anchor: ancla }).setLngLat(coord).addTo(map);
  return el;
}

function flecha() {
  const c = document.createElement('canvas'); c.width = c.height = 36;
  const x = c.getContext('2d');
  x.lineWidth = 6; x.lineCap = x.lineJoin = 'round'; x.strokeStyle = '#fff';
  x.beginPath(); x.moveTo(13, 8); x.lineTo(24, 18); x.lineTo(13, 28); x.stroke();
  return x.getImageData(0, 0, 36, 36);
}

map.on('load', () => {
  map.addImage('flecha', flecha(), { pixelRatio: 2 });
  // El ripio va primero para que los senderos queden encima
  [...SENDEROS].sort((a, b) => (b.id === RIPIO) - (a.id === RIPIO)).forEach(s => {
    map.addSource('s-' + s.id, { type: 'geojson', data: linea(coordsDe(s)) });
    map.addLayer({ id: 'borde-' + s.id, type: 'line', source: 's-' + s.id, layout: redondeada, paint: { 'line-color': '#07100C', 'line-width': ancho(1.9), 'line-opacity': .75 } });
    map.addLayer({ id: 'linea-' + s.id, type: 'line', source: 's-' + s.id, layout: redondeada, paint: { 'line-color': s.color, 'line-width': ancho(1), ...(s.id === RIPIO && { 'line-dasharray': [2.2, 1.6] }) } });
    if (s.unidireccional) map.addLayer({ id: 'sentido-' + s.id, type: 'symbol', source: 's-' + s.id, minzoom: 12.5, layout: { 'symbol-placement': 'line', 'symbol-spacing': 60, 'icon-image': 'flecha', 'icon-size': .8, 'icon-allow-overlap': true } });
    puntas[s.id] = ['inicio', 'fin'].map(t => {
      const el = document.createElement('div');
      el.className = 'punta'; el.style.background = s.color;
      el.addEventListener('click', e => { e.stopPropagation(); abrir('sendero', s.id); });
      new maplibregl.Marker({ element: el }).setLngLat(s.geofence[t]).addTo(map);
      return el;
    });
  });
  SUBSEGMENTOS.forEach(t => {
    const coords = getSubsegmentoCoords(t.id);
    if (coords.length < 2) return;
    map.addSource('t-' + t.id, { type: 'geojson', data: linea(coords) });
    map.addLayer({ id: 'tramo-' + t.id, type: 'line', source: 't-' + t.id, minzoom: 14, layout: redondeada, paint: { 'line-color': t.es_ripio ? '#F5C242' : '#fff', 'line-width': ancho(.45), 'line-dasharray': [1.5, 2.5] } });
    tramos[t.id] = marca({ clase: 'tramo', texto: t.nombre, coord: coords[coords.length >> 1], alTocar: () => abrir('tramo', t.id) });
  });
  map.addSource('ruta', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'ruta-borde', type: 'line', source: 'ruta', layout: redondeada, paint: { 'line-color': '#fff', 'line-width': ancho(2.1) } });
  map.addLayer({ id: 'ruta-linea', type: 'line', source: 'ruta', layout: redondeada, paint: { 'line-color': ['get', 'color'], 'line-width': ancho(1.25) } });

  AREAS_CRITICAS.forEach(a => marca({ clase: 'cruce', icono: a.tipo === 'bifurcacion' ? 'triangle-alert' : 'signpost', texto: a.nombre, coord: a.centro, alTocar: () => abrir('area', a.id) }));
  POIS.forEach(p => marca({ clase: { 'Mirador Kunstmann': 'al-lado', Cumbre: 'sobre' }[p.nombre] || '', icono: ICONO_LUGAR[p.nombre] || 'map-pin', texto: p.nombre, coord: p.coord, alTocar: () => abrir('ruta', DESTINO_LUGAR[p.nombre]) }));
  marca({ clase: 'acceso', icono: 'map-pin', texto: 'Acceso', coord: PARQUE_CONFIG.totem, alTocar: () => abrir('rutas') });
  zoomCambio();
  leerURL();
});

function zoomCambio() { document.body.classList.toggle('cerca', map.getZoom() >= 14.7); }
map.on('zoom', zoomCambio);
map.on('dragstart', () => seguir(false));
map.on('rotate', () => {
  const b = $('btn-norte'), g = map.getBearing();
  b.hidden = Math.abs(g) < 1;
  b.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" style="transform:rotate(${-g}deg)"><path d="M12 2l4.5 10h-9z" fill="#E5383B"/><path d="M12 22l4.5-10h-9z" fill="#F5F9F7"/></svg>`;
});
map.fire('rotate');

// Área de toque amplia: sirve con guantes o en movimiento
map.on('click', e => {
  const r = 14, { x, y } = e.point;
  const ids = SENDEROS.map(s => 'linea-' + s.id).filter(id => map.getLayer(id));
  const cerca = [6, r].map(d => map.queryRenderedFeatures([[x - d, y - d], [x + d, y + d]], { layers: ids })).find(f => f.length);
  if (cerca) abrir('sendero', cerca[0].layer.id.slice(6));
  else if (E.hoja) cerrar();
});

function encuadrar(coords) {
  const padding = movil()
    ? { top: 95, left: 35, right: 75, bottom: Math.min($('hoja').offsetHeight + 20, innerHeight - 260) }
    : { top: 100, left: 450, right: 100, bottom: 60 };
  seguir(false);
  map.easeTo({ ...camara(coords, padding), duration: calmo ? 0 : 900 });
}

// ids = senderos destacados; null = todos
function destacar(ids) {
  SENDEROS.forEach(s => {
    const si = !ids || ids.includes(s.id);
    map.setPaintProperty('linea-' + s.id, 'line-opacity', si ? 1 : .3);
    map.setPaintProperty('borde-' + s.id, 'line-opacity', si ? .75 : .15);
    if (s.unidireccional) map.setPaintProperty('sentido-' + s.id, 'icon-opacity', si ? 1 : .25);
  });
}
const limpiarRuta = () => map.getSource('ruta').setData({ type: 'FeatureCollection', features: [] });

function filtrar(f) {
  E.filtro = f;
  const ve = x => f === 'ALL' || x.disciplinas.includes(f);
  const poner = (id, v) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none');
  SENDEROS.forEach(s => {
    ['borde-', 'linea-', 'sentido-'].forEach(p => poner(p + s.id, ve(s)));
    puntas[s.id].forEach(el => { el.hidden = !ve(s); });
  });
  SUBSEGMENTOS.forEach(t => { poner('tramo-' + t.id, ve(t)); if (tramos[t.id]) tramos[t.id].hidden = !ve(t); });
}

// ───────── Hoja inferior: una sola para todo ─────────
const nivel = d => `<span class="nivel"><i>${[1, 2, 3, 4].map(n => `<b class="${n <= NIVELES[d] ? 'si' : ''}"></b>`).join('')}</i>${d}</span>`;
const datos = pares => `<dl class="datos">${pares.map(([t, v]) => `<div><dt>${t}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const fila = (attr, inicio, titulo, sub, fin = icono('chevron-right', 20)) =>
  `<button class="fila" ${attr}>${inicio}<span class="fila-txt"><strong>${titulo}</strong><span>${sub}</span></span>${fin}</button>`;
const porLargo = (a, b) => a.dist_km - b.dist_km;

const HOJAS = {
  senderos: () => {
    const lista = SENDEROS.filter(s => E.filtro === 'ALL' || s.disciplinas.includes(E.filtro)).sort(porLargo);
    return { titulo: 'Senderos', html: `
      <div class="filtros">${Object.entries(ACTIVIDADES).map(([k, t]) => `<button data-filtro="${k}" aria-pressed="${k === E.filtro}">${t}</button>`).join('')}</div>
      ${lista.map(s => fila(`data-abrir="sendero" data-id="${s.id}"`, `<span class="trazo" style="background:${s.color}"></span>`, s.nombre, `${largo(s.dist_km)} · ${s.dificultad}`)).join('')}` };
  },
  sendero: id => {
    const s = getSenderoById(id);
    if (!s) return null;
    const baja = s.desnivel_neg > s.desnivel_pos;
    const destino = { mirador_puma: 'mirador_del_puma', mirador_kunstmann: 'mirador_kunstmann', cascada: 'cascada', collico1: 'cumbre' }[id];
    return { titulo: s.nombre, padre: 'senderos', ids: [id], coords: coordsDe(s), html: `
      ${datos([['Distancia', largo(s.dist_km)], [baja ? 'Bajada' : 'Subida', Math.max(s.desnivel_pos, s.desnivel_neg) + ' m'], ['Dificultad', nivel(s.dificultad)]])}
      ${s.unidireccional ? `<p class="linea-ic atento">${icono('triangle-alert')}Un solo sentido: ${s.sentido}. No lo recorras al revés.</p>` : ''}
      <p class="parrafo">${s.descripcion}</p>
      <p class="linea-ic">${icono(s.disciplinas.includes('TR') ? 'footprints' : 'bike')}${s.disciplinas.map(d => ACTIVIDADES[d]).join(' · ')}</p>
      ${destino ? `<button class="principal" data-abrir="ruta" data-id="${destino}">${icono('route')}Cómo llegar desde el acceso</button>` : ''}` };
  },
  tramo: id => {
    const t = SUBSEGMENTOS.find(x => x.id === id);
    const p = getSenderoById(t.padre);
    return { titulo: t.nombre, padre: 'senderos', ids: [t.padre], coords: getSubsegmentoCoords(id), html: `
      ${datos([['Distancia', largo(t.dist_km)], ['Parte de', p.nombre]])}
      <button class="secundario" data-abrir="sendero" data-id="${p.id}">Ver ${p.nombre}</button>` };
  },
  rutas: () => ({ titulo: '¿A dónde vas?', html: Object.entries(DESTINOS).sort((a, b) => a[1].dist_total_km - b[1].dist_total_km)
    .map(([k, d]) => fila(`data-abrir="ruta" data-id="${k}"`, `<span class="fila-ic">${icono({ cumbre: 'mountain-snow', cascada: 'droplets' }[k] || 'binoculars', 26)}</span>`, d.nombre, `${largo(d.dist_total_km)} · ${d.tiempo_trek} a pie`)).join('') }),
  ruta: id => {
    const d = DESTINOS[id];
    if (!d) return null;
    const geo = buildDestinoGeoJSON(id);
    const tiempos = [['A pie', d.tiempo_trek], ['Corriendo', d.tiempo_trail], ['En bici', d.tiempo_xc]].filter(t => t[1]);
    return { titulo: d.nombre, padre: 'rutas', ids: [], geo, coords: geo.features.flatMap(f => f.geometry.coordinates), html: `
      ${datos([['Distancia', largo(d.dist_total_km)], ['Subida', d.desnivel_pos + ' m'], ['Dificultad', nivel(d.dificultad)]])}
      <p class="parrafo">${d.descripcion}</p>
      <p class="subt">Desde el acceso principal</p>
      <ol class="pasos">${d.pasos.map(p => `<li style="--c:${p.color}">${p.label.replace(/(\d)\.(\d)/g, '$1,$2').replace('+', 'sube ').replace(/(\d)m\b/g, '$1 m')}</li>`).join('')}</ol>
      <p class="subt">Tiempo estimado de ida</p>
      ${tiempos.map(([t, v]) => `<p class="tiempo">${t}<b>${v}</b></p>`).join('')}
      <button class="secundario" id="terminar" style="margin-top:16px">Terminar ruta</button>` };
  },
  area: id => {
    const a = AREAS_CRITICAS.find(x => x.id === id);
    return { titulo: a.nombre, centro: a.centro, html: `
      <p class="parrafo">${a.descripcion.replace(/(\d)\.(\d)/g, '$1,$2')}</p>
      ${a.opciones.map((o, i) => `<div class="opcion" style="--c:${a.tipo === 'bifurcacion' ? (i ? 'var(--rojo)' : 'var(--verde)') : 'var(--ambar)'}"><strong>${o.titulo.replace(/(\d)\.(\d)/g, '$1,$2')}</strong><p>${o.detalle.replace(/(\d)\.(\d)/g, '$1,$2')}</p></div>`).join('')}` };
  },
  capas: () => ({ titulo: 'Capas del mapa', html: `
    ${Object.entries(CAPAS).map(([k, [ic, t, sub]]) => fila(`data-capa="${k}" aria-pressed="${k === E.capa}"`, icono(ic, 26), t, sub, `<span class="fila-ic">${icono('check', 24, 2.5)}</span>`).replace('class="fila"', 'class="fila capa"')).join('')}
    <p class="linea-ic" style="padding-top:16px">${icono(E.descarga?.ready ? 'check' : 'cloud-download')}<span id="descarga">${textoDescarga()}</span></p>
    <p class="creditos">Imágenes: Esri, Maxar. Calles: © OpenStreetMap. ${RELIEVE_CONFIG.attribution}.</p>` }),
  sos: () => {
    const p = E.pos;
    const numeros = [...(EMERGENCIA_CONFIG.parque ? [{ nombre: 'Equipo del parque', numero: EMERGENCIA_CONFIG.parque, icono: 'trees' }] : []), ...EMERGENCIA_CONFIG.nacionales];
    return { titulo: 'Emergencia', html: `
      <div class="posicion">${p
        ? `<strong>${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</strong><span>${esc(referencia())}<br/>Precisión de ${p.acc} m · ${hace(p.ts)}</span>`
        : `<strong>Sin ubicación todavía</strong><span>${E.gpsError || 'Buscando tu posición. Sal a un lugar despejado.'}</span>`}</div>
      ${p ? `<button class="principal" id="compartir">${icono('share-2')}Enviar mi ubicación</button>` : ''}
      ${numeros.map(n => `<a class="fila llamar" href="tel:${n.numero.replace(/[^\d+]/g, '')}">${icono(n.icono, 26)}<span class="fila-txt"><strong>${n.nombre}</strong><span>Toca para llamar</span></span><b>${n.numero}</b></a>`).join('')}
      <p class="creditos">Si no hay señal, sube a un lugar alto y vuelve a intentar. Dicta los números de tu ubicación al llamar.</p>` };
  }
};

function pintar() {
  const h = HOJAS[E.hoja.tipo](E.hoja.id);
  $('hoja-titulo').textContent = h.titulo;
  $('hoja-cuerpo').innerHTML = h.html;
  $('hoja-volver').hidden = !h.padre;
  $('hoja-volver').onclick = () => abrir(h.padre);
  return h;
}

function abrir(tipo, id) {
  if (!HOJAS[tipo] || (id && !HOJAS[tipo](id))) return;
  E.hoja = { tipo, id };
  const h = pintar();
  $('hoja').inert = false;
  $('hoja').classList.add('abierta');
  $('hoja-cuerpo').scrollTop = 0;
  $('hoja-titulo').focus({ preventScroll: true });
  const pestana = { sendero: 'senderos', tramo: 'senderos', ruta: 'rutas' }[tipo] || tipo;
  document.querySelectorAll('.barra button').forEach(b => b.classList.toggle('activo', b.dataset.hoja === pestana));
  if (!map.getSource('ruta')) return;
  if (tipo !== 'sos' && tipo !== 'capas') {
    E.ruta = h.geo ? id : null;
    h.geo ? map.getSource('ruta').setData(h.geo) : limpiarRuta();
    destacar(h.ids || null);
  }
  if (h.coords) encuadrar(h.coords);
  if (h.centro) { seguir(false); map.easeTo({ center: h.centro, zoom: 16.3, padding: { top: 0, left: movil() ? 0 : 400, right: 0, bottom: movil() ? $('hoja').offsetHeight : 0 }, duration: 800 }); }
}

// Al cerrar, una ruta elegida sigue dibujada: se usa para caminar con ella
function cerrar() {
  E.hoja = null;
  $('hoja').classList.remove('abierta');
  $('hoja').inert = true;
  document.querySelectorAll('.barra button').forEach(b => b.classList.remove('activo'));
  map.setPadding({ top: 0, left: 0, right: 0, bottom: 0 });
  if (map.getSource('ruta') && !E.ruta) destacar(null);
}

document.querySelectorAll('.barra button').forEach(b => b.onclick = () => b.classList.contains('activo') ? cerrar()
  : b.dataset.hoja === 'rutas' && E.ruta ? abrir('ruta', E.ruta) : abrir(b.dataset.hoja));
$('hoja-cerrar').onclick = cerrar;
addEventListener('keydown', e => { if (e.key === 'Escape' && E.hoja) cerrar(); });
$('btn-sos').onclick = () => abrir('sos');
$('hoja-cuerpo').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.abrir) abrir(b.dataset.abrir, b.dataset.id);
  else if (b.dataset.filtro) { if (!map.getSource('ruta')) return; filtrar(b.dataset.filtro); pintar(); }
  else if (b.dataset.capa) {
    E.capa = b.dataset.capa;
    Object.keys(CAPAS).forEach(k => map.setLayoutProperty('base-' + k, 'visibility', k === E.capa ? 'visible' : 'none'));
    pintar();
  }
  else if (b.id === 'compartir') compartir();
  else if (b.id === 'terminar') { E.ruta = null; limpiarRuta(); cerrar(); }
});

// ───────── Emergencia ─────────
function hace(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  return s < 60 ? 'ahora' : `hace ${Math.round(s / 60)} min`;
}
function referencia() {
  let mejor = { d: Infinity };
  SENDEROS.forEach(s => coordsDe(s).forEach(c => {
    const d = haversine(E.pos.lat, E.pos.lng, c[1], c[0]);
    if (d < mejor.d) mejor = { d, s };
  }));
  return mejor.d < 60 ? `En ${mejor.s.nombre}` : mejor.d < 3000 ? `A ${largo(mejor.d / 1000)} de ${mejor.s.nombre}` : 'Fuera del parque';
}
async function compartir() {
  const p = E.pos;
  const texto = `Necesito ayuda en ${PARQUE_CONFIG.nombre}, Valdivia. ${referencia()}. Mi ubicación: ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)} https://maps.google.com/?q=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  try {
    if (navigator.share) return await navigator.share({ text: texto });
    await navigator.clipboard.writeText(texto);
    $('compartir').innerHTML = icono('check') + 'Copiada. Pégala en un mensaje';
  } catch (e) {
    if (e.name !== 'AbortError') $('compartir').textContent = 'No se pudo enviar. Dicta los números de arriba';
  }
}

// ───────── Ubicación ─────────
function seguir(si) { E.seguir = si; $('btn-gps').classList.toggle('activo', si); }

function enParque() {
  const { sw, ne } = PARQUE_CONFIG.bbox, m = .02, p = E.pos;
  return p && p.lng > sw[0] - m && p.lng < ne[0] + m && p.lat > sw[1] - m && p.lat < ne[1] + m;
}

function iniciarGPS() {
  if (!navigator.geolocation) { E.gpsError = 'Este teléfono no entrega ubicación.'; return estado(); }
  if (E.watch !== null) navigator.geolocation.clearWatch(E.watch);
  E.gpsError = null;
  E.watch = navigator.geolocation.watchPosition(posicion, err => {
    if (err.code === 1) {
      navigator.geolocation.clearWatch(E.watch); E.watch = null;
      E.gpsError = 'Ubicación bloqueada. Actívala en los permisos del navegador.';
    } else if (!E.pos) E.gpsError = 'Buscando tu ubicación…';
    estado();
  }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 });
}

function posicion({ coords: c, timestamp }) {
  const primera = !E.pos;
  E.gpsError = null;
  E.pos = { lat: c.latitude, lng: c.longitude, acc: Math.round(c.accuracy), ts: timestamp || Date.now() };
  const ll = [E.pos.lng, E.pos.lat];
  if (!E.marcador) {
    const el = document.createElement('div'); el.className = 'yo';
    E.marcador = new maplibregl.Marker({ element: el }).setLngLat(ll).addTo(map);
  } else E.marcador.setLngLat(ll);
  if (E.seguir) map.easeTo({ center: ll, duration: 600 });
  if (E.hoja?.tipo === 'sos' && primera) pintar();
  estado();
  const v = Visita.leer();
  if (v && window.Monitoreo) Monitoreo.publicar(v.nombre, E.pos.lat, E.pos.lng, c.accuracy);
  CC.checkGeofences(E.pos.lat, E.pos.lng);
  CC.checkAreasCriticas(E.pos.lat, E.pos.lng);
}

$('btn-gps').onclick = () => {
  if (E.watch === null) iniciarGPS();
  if (enParque()) {
    seguir(true);
    map.easeTo({ center: [E.pos.lng, E.pos.lat], zoom: Math.max(map.getZoom(), 15.5), duration: 700 });
  } else {
    verParque();
    if (E.pos) CC.aviso({ icono: 'map-pin', titulo: 'Estás fuera del parque', texto: 'Te mostraremos en el mapa cuando llegues.', ms: 5000 });
    else if (E.gpsError) CC.aviso({ icono: 'map-pin', titulo: 'Sin ubicación', texto: E.gpsError, ms: 7000, nivel: 'alerta' });
  }
};

// ───────── Estado y avisos ─────────
function textoDescarga() {
  const d = E.descarga;
  if (d?.precaching) return `Guardando el mapa: ${Math.round(100 * d.progress.done / (d.progress.total || 1))} %`;
  return d?.ready ? 'Mapa guardado. Funciona sin señal.' : 'El mapa aún no está guardado en este teléfono.';
}
function estado() {
  const d = E.descarga;
  $('estado').textContent = E.gpsError || (d && !d.online ? (d.ready ? 'Sin señal · mapa guardado' : 'Sin señal')
    : d?.precaching ? textoDescarga()
    : E.pos ? (enParque() ? `Ubicación activa · ${E.pos.acc} m` : 'Estás fuera del parque')
    : `${SENDEROS.length} senderos`);
  if ($('descarga')) $('descarga').textContent = textoDescarga();
}

let tAviso;
addEventListener('cc:aviso', ({ detail: a }) => {
  $('aviso-ic').innerHTML = icono(a.icono);
  $('aviso-titulo').textContent = a.titulo;
  $('aviso-detalle').textContent = a.texto;
  $('aviso').classList.toggle('alerta', a.nivel === 'alerta');
  $('aviso').hidden = false;
  $('aviso').onclick = () => {
    $('aviso').hidden = true;
    if (a.area) abrir('area', a.area); else if (a.sendero) abrir('sendero', a.sendero);
  };
  clearTimeout(tAviso);
  tAviso = setTimeout(() => { $('aviso').hidden = true; }, a.ms || 6000);
});

$('btn-voz').onclick = () => {
  const si = CC.toggleAudio();
  $('btn-voz').setAttribute('aria-pressed', si);
  $('btn-voz').innerHTML = icono(si ? 'volume-2' : 'volume-x');
  CC.aviso({ icono: si ? 'volume-2' : 'volume-x', titulo: si ? 'Voz activada' : 'Voz apagada', texto: si ? 'Te avisaremos en cada sendero.' : 'Los avisos seguirán en pantalla.', ms: 2500 });
};
$('btn-norte').onclick = () => map.easeTo({ bearing: 0, duration: 600 });
$('btn-3d').onclick = () => {
  if (!map.getSource('relieve')) return;
  E.tresD = !E.tresD;
  $('btn-3d').setAttribute('aria-pressed', E.tresD);
  map.setTerrain(E.tresD ? { source: 'relieve', exaggeration: RELIEVE_CONFIG.exageracion } : null);
  map.easeTo({ pitch: E.tresD ? 62 : PARQUE_CONFIG.pitch_inicial, duration: calmo ? 0 : 1200 });
};

// ───────── Arranque ─────────
function leerURL() {
  const p = new URLSearchParams(location.search);
  const f = (p.get('disciplina') || '').toUpperCase();
  if (ACTIVIDADES[f]) filtrar(f);
  const destino = p.get('destino') || p.get('ruta');
  if (p.get('trail')) abrir('sendero', p.get('trail'));
  else if (destino) abrir('ruta', destino);
}

$('comenzar').onclick = () => {
  CC.unlockAudio();
  CC.requestWakeLock();
  iniciarGPS();
  $('entrada').classList.add('fuera');
  setTimeout(CC.bienvenida, 700);
  if (OFFLINE_CONFIG.enabled) OfflineManager.register().then(() => OfflineManager.precacheTiles());
};
OfflineManager.onChange(d => { E.descarga = d; estado(); });
CC.onVisibilityResume(() => { if (E.watch !== null) iniciarGPS(); });

pintarIconos();
$('parque').textContent = PARQUE_CONFIG.nombre;
const visita = Visita.leer();
if (visita) $('saludo').innerHTML = `Hola, <em>${esc(visita.nombre.split(' ')[0])}</em>`;
Visita.enviar().catch(() => {});
estado();
