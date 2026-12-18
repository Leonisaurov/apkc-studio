import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  TIPOS_DESTINO, ESTADOS_DESTINO, CAPACIDADES_DESTINO, ESTADOS_EJECUCION,
  crearRegistroDestinos, crearArtefactoEjecucion, mismoArtefacto, crearControladorEjecucion,
} from "./destinos-ejecucion.mjs";

const digestA = "a".repeat(64);
const artifact = (extra = {}) => crearArtefactoEjecucion({
  proyectoId: "p1", buildId: "b1", paquete: "com.ejemplo.app", actividad: ".MainActivity",
  digest: digestA, minSdk: 21, targetSdk: 33, compileSdk: 34, formato: "apk", ...extra,
});
const caps = (extra = {}) => ({ desplegar: true, iniciar: true, detener: true,
  registrar: true, reiniciar: false, desconectar: true, ...extra });

function diferido() {
  let resolver, rechazar;
  const promesa = new Promise((ok, mal) => { resolver = ok; rechazar = mal; });
  return { promesa, resolver, rechazar };
}

test("registro explícito: sin selección automática, duplicados y capacidades honestas", () => {
  assert.deepEqual(TIPOS_DESTINO, ["apk-simulator", "physical"]);
  assert.ok(ESTADOS_DESTINO.includes("autorizacion-pendiente"));
  assert.ok(CAPACIDADES_DESTINO.includes("registrar"));
  assert.ok(ESTADOS_EJECUCION.includes("build-fallido"));
  const r = crearRegistroDestinos();
  const sim = r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "APK Simulator", capacidades: caps() });
  assert.equal(Object.isFrozen(sim), true);
  assert.equal(Object.isFrozen(sim.capacidades), true);
  assert.equal(sim.capacidades.registrar, true);
  assert.equal(sim.capacidades.desconectar, true);
  assert.equal(r.seleccionado(), null, "registrar no selecciona implícitamente");
  assert.throws(() => r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "otro", capacidades: {} }), /duplicado/);
  assert.throws(() => r.registrar({ id: "x", tipo: "usb", nombre: "x", capacidades: {} }), /Tipo/);
  assert.throws(() => r.registrar({ id: "x", tipo: "apk-simulator", nombre: "x", capacidades: { inventada: true } }), /desconocida/);
  assert.throws(() => r.registrar({ id: "x", tipo: "apk-simulator", nombre: "x", capacidades: { desplegar: "sí" } }), /booleana/);
  assert.equal(r.seleccionar("no-existe"), false);
  assert.equal(r.seleccionar("sim"), true);
  assert.equal(r.seleccionado().id, "sim");
  const copia = r.obtener("sim");
  assert.equal(Object.isFrozen(copia), true);
  assert.equal(r.actualizarEstado("sim", "desconectado"), true);
  assert.equal(r.obtener("sim").estado, "desconectado");
  assert.equal(r.seleccionado().id, "sim");
  assert.equal(r.seleccionar(null), true);
  assert.equal(r.seleccionado(), null);
});

test("consentimiento físico separado del simulador", () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "usb-1", tipo: "physical", nombre: "Teléfono A",
    estado: "conectado", capacidades: caps(), consentido: false });
  assert.equal(r.autorizar("usb-1", true), true);
  assert.equal(r.obtener("usb-1").consentido, true);
  assert.equal(r.autorizar("usb-1", false), true);
  assert.equal(r.obtener("usb-1").consentido, false);
  r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "APK Simulator", capacidades: caps() });
  assert.equal(r.autorizar("sim", true), false, "el simulador no usa consentimiento USB");
  assert.equal(r.autorizar("no-existe", true), false);
});

test("artefacto inmutable validado y comparación de identidad", () => {
  const a = artifact({ digest: digestA.toUpperCase() });
  assert.equal(a.digest, digestA);
  assert.equal(Object.isFrozen(a), true);
  assert.equal(mismoArtefacto(a, artifact()), true);
  assert.equal(mismoArtefacto(a, artifact({ buildId: "b2" })), false);
  assert.equal(mismoArtefacto(a, artifact({ digest: "b".repeat(64) })), false);
  assert.equal(mismoArtefacto(a, null), false);
  assert.throws(() => artifact({ paquete: "invalido" }), /paquete/);
  assert.throws(() => artifact({ digest: "abc" }), /SHA-256/);
  assert.throws(() => artifact({ formato: "aab" }), /APK/);
  assert.throws(() => artifact({ minSdk: 0 }), /entero positivo/);
  assert.throws(() => artifact({ compileSdk: "34" }), /entero positivo/);
});

test("capacidad no soportada no llama al adaptador y queda no-soportado", async () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim",
    capacidades: caps({ desplegar: false }) });
  r.seleccionar("sim");
  let llamado = 0;
  const c = crearControladorEjecucion({ registro: r,
    adaptadores: { sim: { deployAndLaunch: async () => { llamado += 1; return "r"; } } } });
  c.preparar(artifact());
  const res = await c.iniciar();
  assert.equal(res.ok, false);
  assert.equal(res.estado, "no-soportado");
  assert.equal(llamado, 0);
  assert.equal(c.estadoActual().estado, "no-soportado");
});

test("físico sin consentimiento o desconectado no despliega ni cambia de destino", async () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "usb-1", tipo: "physical", nombre: "Teléfono A", capacidades: caps() });
  r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r.seleccionar("usb-1");
  let llamadas = [];
  const adaptadores = {
    "usb-1": { deployAndLaunch: async () => { llamadas.push("usb-1"); return "r-usb"; } },
    sim: { deployAndLaunch: async () => { llamadas.push("sim"); return "r-sim"; } },
  };
  const c = crearControladorEjecucion({ registro: r, adaptadores });
  c.preparar(artifact());
  let res = await c.iniciar();
  assert.equal(res.ok, false);
  assert.match(res.motivo, /autorización explícita/);
  assert.deepEqual(llamadas, []);

  r.autorizar("usb-1", true);
  r.actualizarEstado("usb-1", "desconectado");
  res = await c.iniciar();
  assert.equal(res.ok, false);
  assert.equal(res.estado, "desconectado");
  assert.match(res.motivo, /no está conectado/);
  assert.equal(r.seleccionado().id, "usb-1", "no hay fallback al simulador");
  assert.deepEqual(llamadas, []);
  assert.equal(r.autorizar("usb-1", false), true);
  r.actualizarEstado("usb-1", "conectado");
  res = await c.iniciar();
  assert.match(res.motivo, /autorización explícita/);
});

test("el controlador captura destino y artefacto al iniciar y rechaza cambios durante la ejecución", async () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r.seleccionar("sim");
  const d = diferido();
  let recibido = null, señal = null;
  const c = crearControladorEjecucion({ registro: r,
    adaptadores: { sim: { deployAndLaunch: async (art, sig) => { recibido = art; señal = sig; return d.promesa; } } } });
  const original = artifact();
  c.preparar(original);
  const promesaInicio = c.iniciar();
  assert.equal(c.estadoActual().estado, "desplegando");
  assert.equal(c.estadoActual().destinoId, "sim");
  assert.equal(mismoArtefacto(recibido, original), true);
  assert.ok(recibido !== null && Object.isFrozen(recibido));
  const rechazo = c.preparar(artifact({ buildId: "b2" }));
  assert.equal(rechazo.estado, "desplegando");
  assert.match(rechazo.motivo, /ejecución en curso/);
  assert.equal(mismoArtefacto(c.estadoActual().artefacto, original), true);
  d.resolver({ runId: "run-42" });
  assert.deepEqual(await promesaInicio, { ok: true, estado: "ejecutando", runId: "run-42" });
  assert.equal(c.estadoActual().estado, "ejecutando");
  assert.equal(mismoArtefacto(c.estadoActual().artefacto, original), true);
  assert.equal(señal.aborted, false);
});

test("detener cancela despliegue asíncrono, llama a stop si está soportado y no revive el estado", async () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r.seleccionar("sim");
  const d = diferido();
  let detenidoId = null;
  let señal = null;
  const c = crearControladorEjecucion({ registro: r, adaptadores: { sim: {
    deployAndLaunch: async (_art, sig) => { señal = sig; return d.promesa; },
    stop: async (id) => { detenidoId = id; },
  } } });
  c.preparar(artifact());
  const p = c.iniciar();
  d.resolver({ runId: "run-1" });
  assert.equal((await p).estado, "ejecutando");
  const res = await c.detener();
  assert.equal(res.ok, true);
  assert.equal(estadoEsperado(c), "detenido");
  assert.equal(señal.aborted, true);
  assert.equal(detenidoId, "run-1");
  assert.equal((await c.detener()).ok, false, "detener es idempotente y no relanza");

  const r2 = crearRegistroDestinos();
  r2.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r2.seleccionar("sim");
  const d2 = diferido();
  let senal2 = null;
  const c2 = crearControladorEjecucion({ registro: r2, adaptadores: { sim: {
    deployAndLaunch: async (_art, sig) => { senal2 = sig; return d2.promesa; },
    stop: async () => {},
  } } });
  c2.preparar(artifact());
  const p2 = c2.iniciar();
  const resCancelar = await c2.detener();
  assert.equal(resCancelar.ok, true);
  assert.equal(c2.estadoActual().estado, "detenido");
  assert.equal(senal2.aborted, true);
  d2.resolver({ runId: "tarde" });
  assert.equal((await p2).ok, false);
  assert.equal(c2.estadoActual().estado, "detenido", "una promesa tardía no revive el estado");
});

function estadoEsperado(c) { return c.estadoActual().estado; }

test("estados de build y SDK: no se ejecuta un build fallido o sin SDK", async () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r.seleccionar("sim");
  let llamado = 0;
  const c = crearControladorEjecucion({ registro: r,
    adaptadores: { sim: { deployAndLaunch: async () => { llamado += 1; return "r"; } } } });
  assert.equal(c.estadoActual().estado, "sin-proyecto");
  assert.match((await c.iniciar()).motivo, /No hay proyecto/);
  c.preparar(artifact(), { sdkPendiente: true });
  assert.equal(c.estadoActual().estado, "sdk-pendiente");
  assert.match((await c.iniciar()).motivo, /SDK/);
  c.marcarSdkListo();
  assert.equal(c.estadoActual().estado, "listo");
  c.marcarGuardando();
  assert.equal(c.estadoActual().estado, "guardando");
  c.marcarCompilando();
  assert.equal(c.estadoActual().estado, "compilando");
  assert.match((await c.iniciar()).motivo, /compilación/);
  c.marcarBuildFallido("falta android.jar");
  assert.equal(c.estadoActual().estado, "build-fallido");
  assert.match(c.estadoActual().error, /android\.jar/);
  assert.equal((await c.iniciar()).ok, false);
  assert.equal(llamado, 0, "un build fallido no instala el artefacto anterior");
  c.preparar(artifact({ buildId: "b2" }));
  assert.equal(c.estadoActual().estado, "listo");
  assert.equal((await c.iniciar()).ok, true);
  assert.equal(llamado, 1);
});

test("desconexión del destino activo no cambia la selección ni reinstala en otro", async () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "usb-1", tipo: "physical", nombre: "A", capacidades: caps(), consentido: true });
  r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r.seleccionar("usb-1");
  const d = diferido();
  let llamadas = 0;
  const c = crearControladorEjecucion({ registro: r, adaptadores: {
    "usb-1": { deployAndLaunch: async (_a, sig) => { d.sig = sig; return d.promesa; }, stop: async () => {} },
    sim: { deployAndLaunch: async () => { llamadas += 1; return "r-sim"; } },
  } });
  c.preparar(artifact());
  const p = c.iniciar();
  assert.equal(c.estadoActual().estado, "desplegando");
  assert.equal(c.marcarDestinoDesconectado("usb-1"), true);
  assert.equal(c.estadoActual().estado, "desconectado");
  assert.equal(c.estadoActual().artefacto !== null, true, "conserva el artefacto al desconectar");
  assert.equal(c.estadoActual().destinoId, "usb-1");
  assert.equal(d.sig.aborted, true);
  assert.equal(r.seleccionado().id, "usb-1");
  assert.equal(r.obtener("usb-1").estado, "desconectado");
  d.resolver({ runId: "tarde" });
  await p;
  assert.equal(c.estadoActual().estado, "desconectado");
  assert.equal(llamadas, 0);
  assert.equal(c.marcarDestinoDesconectado("no-existe"), false);
});

test("observadores, error de despliegue y suscripción de registro opcional", async () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r.registrar({ id: "sim-sin-log", tipo: "apk-simulator", nombre: "Sin log",
    capacidades: caps({ registrar: false }) });
  r.seleccionar("sim");
  const eventos = [];
  let bajaLog = null;
  const c = crearControladorEjecucion({ registro: r, adaptadores: {
    sim: { deployAndLaunch: async () => "run-7",
      subscribeLogs: (id, fn) => { assert.equal(id, "run-7"); fn("log 1"); return () => { bajaLog = true; }; } },
    "sim-sin-log": { deployAndLaunch: async () => "run-8", subscribeLogs: () => { throw new Error("no"); } },
  } });
  const baja = c.suscribir((v) => {
    eventos.push(v.estado);
    if (v.estado === "listo") throw new Error("observador roto");
  });
  c.preparar(artifact());
  assert.equal(eventos.includes("listo"), true);
  assert.equal((await c.iniciar()).ok, true);
  const logs = [];
  const desuscribirLog = c.suscribirRegistro((línea) => logs.push(línea));
  assert.equal(typeof desuscribirLog, "function");
  assert.deepEqual(logs, ["log 1"]);
  desuscribirLog();
  assert.equal(bajaLog, true);
  baja();
  const antes = eventos.length;
  await c.detener();
  assert.equal(eventos.length, antes, "desuscribir quita al observador");

  const c2 = crearControladorEjecucion({ registro: r, adaptadores: {
    sim: { deployAndLaunch: async () => { throw new Error("USB perdido"); } },
  } });
  c2.preparar(artifact());
  const res = await c2.iniciar();
  assert.equal(res.ok, false);
  assert.match(res.error, /USB perdido/);
  assert.equal(c2.estadoActual().estado, "detenido");
  assert.equal(c2.estadoActual().runId, null);

  r.seleccionar("sim-sin-log");
  const c3 = crearControladorEjecucion({ registro: r, adaptadores: {
    "sim-sin-log": { deployAndLaunch: async () => "run-8", subscribeLogs: () => { throw new Error("no"); } },
  } });
  c3.preparar(artifact());
  await c3.iniciar();
  assert.equal(c3.suscribirRegistro(() => {}), null);
});

test("el contrato queda encadenado a npm test y CI", () => {
  const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
  assert.match(pkg.scripts.test, /node --test prueba-destinos-ejecucion\.mjs/);
  const workflow = readFileSync(new URL("./.github/workflows/test.yml", import.meta.url), "utf8");
  assert.match(workflow, /node --test prueba-destinos-ejecucion\.mjs/);
});
