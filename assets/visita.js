// Registro de la visita: dura 12 horas en este teléfono, aunque se cierre el navegador.
window.Visita = (() => {
  const CLAVE = 'collico_visita';
  const DURA = 12 * 3600 * 1000;
  function leer() {
    try {
      const v = JSON.parse(localStorage.getItem(CLAVE));
      return v && Date.now() - v.inicio < DURA ? v : null;
    } catch (e) { return null; }
  }
  const guardar = v => { try { localStorage.setItem(CLAVE, JSON.stringify(v)); } catch (e) {} };
  // Si no hay señal al registrarse, queda pendiente y se envía al abrir el mapa
  async function enviar() {
    const v = leer();
    if (!v || !v.pendiente || !APPS_SCRIPT_URL || APPS_SCRIPT_URL.startsWith('TODO')) return;
    const f = new FormData();
    Object.entries(v.pendiente).forEach(([k, x]) => f.append(k, x));
    await fetch(APPS_SCRIPT_URL, { method: 'POST', body: f, mode: 'no-cors', keepalive: true });
    delete v.pendiente;
    guardar(v);
  }
  return { leer, guardar, enviar, borrar: () => localStorage.removeItem(CLAVE) };
})();
