// =============================================================================
// COLLICO BOSQUE ABIERTO — cc.js (Collico Companion)
// Módulo autocontenido: Voz · Geofence · Avisos · Wake Lock
// 
// Diseñado con FEATURE DETECTION para que falle silenciosamente en dispositivos
// que no soporten alguna API (ej. iOS no tiene navigator.vibrate, iOS < 16.4
// no tiene Wake Lock, etc.). El núcleo crítico (mapa + GPS) NUNCA depende
// de estas APIs.
// 
// Depende de: assets/senderos.js (PARQUE_CONFIG, SENDEROS)
// =============================================================================

window.CC = (() => {
  'use strict';

  // ─────────────────────────────────────────────────────────────────────────
  // 1. VOZ — frases grabadas (assets/voz). La voz del teléfono queda de respaldo.
  // ─────────────────────────────────────────────────────────────────────────
  let _audioEnabled = true;
  let _desbloqueado = false;
  let _sonando = false;
  let _turno = 0;
  const _cola = [];
  const _audio = new Audio();
  const _tts = 'speechSynthesis' in window;
  // iOS solo deja sonar después un <audio> que ya sonó dentro de un toque
  const _SILENCIO = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

  function unlockAudio() {
    if (_desbloqueado) return;
    _desbloqueado = true;
    _audio.src = _SILENCIO;
    _audio.play().catch(() => {});
    if (_tts) { const u = new SpeechSynthesisUtterance(''); u.volume = 0; speechSynthesis.speak(u); }
  }

  function _hablarTelefono(texto, fin) {
    if (!_tts || !texto) return fin();
    const u = new SpeechSynthesisUtterance(texto);
    u.lang = 'es-CL'; u.rate = 0.95;
    const v = speechSynthesis.getVoices().find(x => x.lang.startsWith('es'));
    if (v) u.voice = v;
    u.onend = u.onerror = fin;
    speechSynthesis.speak(u);
  }

  async function _siguiente() {
    const item = _cola.shift();
    if (!item) { _sonando = false; return; }
    _sonando = true;
    const turno = ++_turno;
    let listo = false;
    const fin = () => { if (listo || turno !== _turno) return; listo = true; _siguiente(); };
    try {
      const r = await fetch(`assets/voz/${item.clip}.mp3`);
      if (!r.ok) throw new Error('sin audio');
      const url = URL.createObjectURL(await r.blob());
      if (turno !== _turno) { URL.revokeObjectURL(url); return; }
      _audio.onended = () => { URL.revokeObjectURL(url); fin(); };
      _audio.src = url;
      await _audio.play();
    } catch (e) {
      if (turno === _turno) _hablarTelefono(item.texto, fin);
    }
  }

  function _callar() {
    _turno++;
    _cola.length = 0;
    _sonando = false;
    _audio.pause();
    if (_tts) speechSynthesis.cancel();
  }

  /** prioridad = true interrumpe lo que esté sonando (avisos de peligro). */
  function decir(clip, texto, prioridad) {
    if (!_audioEnabled) return;
    if (prioridad) _callar();
    _cola.push({ clip, texto });
    if (!_sonando) _siguiente();
  }

  function toggleAudio() {
    unlockAudio();
    _audioEnabled = !_audioEnabled;
    if (!_audioEnabled) _callar();
    return _audioEnabled;
  }


  // ─────────────────────────────────────────────────────────────────────────
  // 2. GEOFENCE — Alertas de proximidad
  // ─────────────────────────────────────────────────────────────────────────
  const RADIO_GEOFENCE_M = 50;            // Radio de detección activa
  const _visited         = new Set();     // IDs activados esta sesión

  function _distMeters(la1, lo1, la2, lo2) {
    const R  = 6371000;
    const p1 = la1 * Math.PI / 180, p2 = la2 * Math.PI / 180;
    const dp = (la2-la1) * Math.PI / 180, dl = (lo2-lo1) * Math.PI / 180;
    const a  = Math.sin(dp/2)**2 + Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;
    return R * 2 * Math.asin(Math.sqrt(a));
  }

  /**
   * Verifica si el usuario está dentro de algún geofence y dispara alerta.
   * 
   * LÓGICA DEL MÁS CERCANO:
   * Si la persona está dentro de VARIOS geofences simultáneamente (zonas
   * donde se solapan radios, como el acceso al Tótem o transiciones entre
   * senderos), solo se dispara la alerta del geofence cuyo CENTRO esté
   * más cercano al GPS de la persona. Los demás se ignoran en este tick.
   *
   * Cada geofence se activa máximo UNA VEZ por sesión. Si después la
   * persona avanza y entra exclusivamente en otro geofence (que aún no
   * se ha disparado), ese se dispara normalmente.
   *
   * Esto resuelve los conflictos de proximidad sin necesidad de radios
   * súper chicos — es el mismo enfoque de Wikiloc/Strava.
   */
  function checkGeofences(userLat, userLng) {
    if (typeof window.SENDEROS === 'undefined') return;

    // 1. Recolectar TODOS los geofences donde la persona está dentro del radio
    const activos = [];
    for (const s of window.SENDEROS) {
      if (!s.geofence) continue;

      if (s.geofence.inicio) {
        const key = s.id + '_inicio';
        const d   = _distMeters(userLat, userLng, s.geofence.inicio.lat, s.geofence.inicio.lng);
        if (d <= (s.geofence.inicio.radio || RADIO_GEOFENCE_M)) {
          activos.push({ key, sendero: s, tipo: 'inicio', distancia: d });
        }
      }
      if (s.geofence.fin) {
        const key = s.id + '_fin';
        const d   = _distMeters(userLat, userLng, s.geofence.fin.lat, s.geofence.fin.lng);
        if (d <= (s.geofence.fin.radio || RADIO_GEOFENCE_M)) {
          activos.push({ key, sendero: s, tipo: 'fin', distancia: d });
        }
      }
    }

    if (activos.length === 0) return;

    // 2. Filtrar los que aún NO se dispararon en esta sesión
    const candidatos = activos.filter(a => !_visited.has(a.key));
    if (candidatos.length === 0) return;

    // 3. Disparar SOLO el de centro más cercano
    candidatos.sort((a, b) => a.distancia - b.distancia);
    const winner = candidatos[0];
    _visited.add(winner.key);
    const tipo = _tipoReal(winner.sendero, winner.tipo);
    if (tipo) _triggerAlert(winner.sendero, tipo);
  }

  // Un sendero bidireccional se puede empezar por cualquier punta: la primera que
  // se pisa es el inicio y la segunda el final. Los que llevan a un lugar no.
  const _CON_DESTINO = ['mirador_puma', 'mirador_kunstmann', 'cascada'];
  function _tipoReal(s, tipo) {
    if (s.unidireccional) return tipo;
    const otra = _visited.has(s.id + (tipo === 'inicio' ? '_fin' : '_inicio'));
    if (_CON_DESTINO.includes(s.id)) return (tipo === 'inicio' && otra) ? null : tipo;
    return otra ? 'fin' : 'inicio';
  }

  /**
   * Detecta si el usuario está dentro de un área crítica (polígono) y
   * dispara una alerta especial de orientación. Una vez por sesión por área.
   */
  function checkAreasCriticas(userLat, userLng) {
    if (typeof window.AREAS_CRITICAS === 'undefined') return;
    if (typeof window.pointInArea !== 'function') return;
    
    for (const area of window.AREAS_CRITICAS) {
      const key = 'area_' + area.id;
      if (_visited.has(key)) continue;
      if (window.pointInArea(userLng, userLat, area.poligono)) {
        _visited.add(key);
        _triggerAreaAlert(area);
        break;
      }
    }
  }

  function _triggerAreaAlert(area) {
    const tts = area.mensaje_tts || `Estás en ${area.nombre}. Punto de orientación del parque.`;
    if ('vibrate' in navigator) {
      try { navigator.vibrate([200, 100, 200, 100, 200]); } catch(e) {}
    }
    decir('area_' + area.id, tts, true);
    aviso({ icono: area.tipo === 'bifurcacion' ? 'triangle-alert' : 'signpost', titulo: area.nombre,
            texto: area.tipo === 'bifurcacion' ? 'Dobla a la derecha. Toca para ver el detalle.' : 'Toca para ver cómo volver al acceso.',
            nivel: 'alerta', ms: 12000, area: area.id });
  }

  function _triggerAlert(s, tipo) {
    const inicio = tipo === 'inicio';
    const texto = inicio
      ? `Entrando a ${s.nombre}. ${s.dificultad}.`
      : `Llegaste al final de ${s.nombre}. Buen recorrido.`;
    // Vibración (Android, no iOS — feature detection silenciosa)
    if ('vibrate' in navigator) {
      try { navigator.vibrate([100, 50, 100]); } catch(e) {}
    }

    decir(`${s.id}_${tipo}`, texto, false);
    aviso({ icono: inicio ? 'signpost' : 'flag', titulo: s.nombre,
            texto: inicio ? `Estás entrando · ${s.dificultad} · ${String(s.dist_km).replace('.', ',')} km` : 'Llegaste. Buen recorrido.',
            ms: 7000, sendero: s.id });
  }


  // ─────────────────────────────────────────────────────────────────────────
  // 3. AVISO visual — lo dibuja la página (mapa.js)
  // ─────────────────────────────────────────────────────────────────────────
  function aviso(datos) {
    window.dispatchEvent(new CustomEvent('cc:aviso', { detail: datos }));
  }


  // ─────────────────────────────────────────────────────────────────────────
  // 4. WAKE LOCK — Pantalla siempre activa
  // ─────────────────────────────────────────────────────────────────────────
  const _wakeLockAvailable = ('wakeLock' in navigator);
  let _wakeLock = null;

  async function requestWakeLock() {
    if (!_wakeLockAvailable || _wakeLock) return false;
    try {
      _wakeLock = await navigator.wakeLock.request('screen');
      _wakeLock.addEventListener('release', () => {
        _wakeLock = null;
        // Re-arma al volver el foco a la pestaña
        if (document.visibilityState === 'visible') {
          requestWakeLock();
        }
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  async function releaseWakeLock() {
    if (_wakeLock) {
      try { await _wakeLock.release(); } catch(e) {}
      _wakeLock = null;
    }
  }

  function isWakeLockAvailable() { return _wakeLockAvailable; }

  // ─────────────────────────────────────────────────────────────────────────
  // 5. VISIBILITY CHANGE — Reanuda lo necesario al volver de background
  // 
  // Crítico para iOS: cuando la pestaña pierde foco (llamada, otra app),
  // iOS suspende JS y libera el wake lock. Al volver, hay que:
  //   1. Re-armar wake lock
  //   2. Notificar a quien escuche (ej. mapa.html re-arma watchPosition GPS)
  // ─────────────────────────────────────────────────────────────────────────
  const _visibilityListeners = [];

  function onVisibilityResume(callback) {
    _visibilityListeners.push(callback);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      // 1. Re-armar wake lock si estaba activo antes
      if (_wakeLockAvailable && !_wakeLock) {
        requestWakeLock();
      }
      // 2. Disparar listeners (GPS, Firebase, etc.)
      _visibilityListeners.forEach(cb => {
        try { cb(); } catch(e) { /* silencioso */ }
      });
    }
  });


  function bienvenida() {
    decir('bienvenida', `Te damos la bienvenida al ${window.PARQUE_CONFIG.nombre}.`, false);
  }

  return {
    decir, unlockAudio, toggleAudio, bienvenida, aviso,
    checkGeofences, checkAreasCriticas,
    requestWakeLock, releaseWakeLock, onVisibilityResume
  };
})();
