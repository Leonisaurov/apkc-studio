// WebKit (el motor de Safari) sobre el sitio empaquetado. Corre en GitHub Actions con Playwright;
// no es Safari real, pero comprueba el mismo motor en un runner limpio (§181).
// Uso: SITIO_DIR=../sitio node prueba-webkit.js
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sitio = path.resolve(process.env.SITIO_DIR || path.join(__dirname, "..", "sitio"));
const PUERTO = Number(process.env.SITIO_SERVIDOR_PORT || 8803);
const URL_BASE = `http://127.0.0.1:${PUERTO}/index.html`;

let chromium;
let fallos = 0;
try {
  ({ webkit: chromium } = await import("playwright"));
} catch (e) {
  // Sin playwright esta prueba no mide WebKit: antes salía con 0 y daba un verde vacío.
  fallos++;
  console.log("  FALLA sin playwright: la prueba de WebKit no puede correr (solo corre en CI con la dependencia instalada)");
  console.log("webkit: " + fallos + " problemas");
  process.exit(1);
}

const comprueba = (nombre, cond, detalle) => {
  if (cond) console.log("  ok   " + nombre);
  else { fallos++; console.log("  FALLA " + nombre + (detalle ? " — " + detalle : "")); }
};

const servidor = spawn(process.execPath, [path.join(__dirname, "servidor-estatico.js"), String(PUERTO)], {
  cwd: __dirname, env: { ...process.env, SITIO_DIR: sitio }, stdio: "ignore",
});
const navegador = await chromium.launch({ headless: true });
try {
  const contexto = await navegador.newContext({ viewport: { width: 1280, height: 800 } });
  const pagina = await contexto.newPage();
  const externas = [];
  const origen = new URL(URL_BASE).origin;
  const esAjena = (url) => {
    try { return new URL(url).origin !== origen; }
    catch (e) { return true; }
  };
  pagina.on("request", (r) => { if (esAjena(r.url())) externas.push(r.url()); });
  // En Playwright el handshake de un WebSocket no se emite como `request`: sin este listener un
  // `wss://` ajeno se escapaba del gate, igual que se le escapaba a prueba-sitio.js antes de
  // instrumentar `Network.webSocketCreated`.
  pagina.on("websocket", (ws) => { if (esAjena(ws.url())) externas.push(ws.url()); });
  await pagina.goto(URL_BASE);
  await pagina.waitForFunction(() => crossOriginIsolated && !!navigator.serviceWorker.controller,
    null, { timeout: 30000 });
  const aislado = await pagina.evaluate(() => crossOriginIsolated && !!navigator.serviceWorker.controller);
  comprueba("WebKit aísla el origen con el service worker", aislado);
  const listo = await pagina.evaluate(() => !!document.getElementById("codigo"));
  comprueba("la página carga en WebKit", listo);
  comprueba("ninguna petición sale del origen", externas.length === 0, JSON.stringify(externas.slice(0, 3)));
} catch (e) {
  fallos++;
  console.log("  FALLA: " + (e && e.message ? e.message : String(e)));
} finally {
  await navegador.close();
  servidor.kill("SIGKILL");
}
console.log(fallos ? "webkit: " + fallos + " problemas" : "webkit: todo en orden");
process.exit(fallos ? 1 : 0);
