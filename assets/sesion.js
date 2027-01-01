// Conexión a Firebase del visitante: entra como anónimo y solo puede escribir lo suyo.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js';
import { getDatabase, ref, set, remove } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js';

const app = initializeApp(window.FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getDatabase(app);
let uid = null;
let ultimoPunto = 0;
let ultimaPosicion = 0;

async function entrar() {
  if (uid) return uid;
  uid = (await signInAnonymously(auth)).user.uid;
  return uid;
}

window.Monitoreo = {
  async publicar(nombre, lat, lng, acc) {
    const ahora = Date.now();
    if (ahora - ultimaPosicion < 5000) return;
    ultimaPosicion = ahora;
    try {
      const id = await entrar();
      const punto = { lat, lng, acc: Math.round(acc) };
      set(ref(db, 'visitantes/' + id), { nombre: nombre.slice(0, 80), ...punto, ts: ahora }).catch(e => console.warn('Posición:', e.code));
      if (ahora - ultimoPunto > 60000) {
        ultimoPunto = ahora;
        set(ref(db, `recorridos/${id}/${ahora}`), punto).catch(e => console.warn('Recorrido:', e.code));
      }
    } catch (e) { console.warn('Monitoreo no disponible:', e.code || e.message); }
  },
  async salir() {
    if (uid) remove(ref(db, 'visitantes/' + uid)).catch(() => {});
  }
};
