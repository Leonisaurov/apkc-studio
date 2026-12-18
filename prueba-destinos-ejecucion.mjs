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
  assert.throws(() => r.registrar({ id: "x", tipo: "apk-simulator", nombre: "x", estado: "volando", capacidades: {} }), /Estado de destino/);
  assert.throws(() => r.registrar({ id: "x", tipo: "physical", nombre: "x", consentido: "sí", capacidades: {} }), /consentido/);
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
  assert.equal(mismoArtefacto(a, artifact({ minSdk: 22 })), false);
  assert.equal(mismoArtefacto(a, artifact({ targetSdk: 34 })), false);
  assert.equal(mismoArtefacto(a, artifact({ compileSdk: 35 })), false);
  assert.equal(mismoArtefacto(a, null), false);
  assert.throws(() => artifact({ paquete: "invalido" }), /paquete/);
  assert.throws(() => artifact({ paquete: "Com.Ejemplo.App" }), /paquete/);
  assert.throws(() => artifact({ digest: "abc" }), /SHA-256/);
  assert.throws(() => artifact({ formato: "aab" }), /APK/);
  assert.throws(() => artifact({ minSdk: 0 }), /entero positivo/);
  assert.throws(() => artifact({ compileSdk: "34" }), /entero positivo/);
  assert.throws(() => artifact({ targetSdk: 1.5 }), /entero positivo/);
  assert.throws(() => artifact({ minSdk: 33, targetSdk: 21 }), /targetSdk/);
  assert.throws(() => artifact({ targetSdk: 35, compileSdk: 34 }), /compileSdk/);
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

  const r2 = crearRegistroDestinos();
  r2.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim",
    capacidades: caps({ iniciar: false }) });
  r2.seleccionar("sim");
  let llamado2 = 0;
  const c2 = crearControladorEjecucion({ registro: r2,
    adaptadores: { sim: { deployAndLaunch: async () => { llamado2 += 1; return "r"; } } } });
  c2.preparar(artifact());
  const res2 = await c2.iniciar();
  assert.equal(res2.ok, false);
  assert.equal(res2.estado, "no-soportado");
  assert.equal(llamado2, 0);

  const r3 = crearRegistroDestinos();
  r3.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r3.seleccionar("sim");
  const c3 = crearControladorEjecucion({ registro: r3, adaptadores: {} });
  c3.preparar(artifact());
  assert.equal((await c3.iniciar()).estado, "no-soportado");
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

test("revocar permiso al anunciar desplegando impide llamar al adaptador", async () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "usb-1", tipo: "physical", nombre: "A", capacidades: caps(), consentido: true });
  r.seleccionar("usb-1");
  let llamadas = 0;
  let c = null;
  c = crearControladorEjecucion({ registro: r, adaptadores: {
    "usb-1": { deployAndLaunch: async () => { llamadas += 1; return "r"; }, stop: async () => {} },
  } });
  c.suscribir((vista) => {
    if (vista.estado === "desplegando") r.autorizar("usb-1", false);
  });
  c.preparar(artifact());
  const res = await c.iniciar();
  assert.equal(res.ok, false);
  assert.equal(llamadas, 0, "el adaptador no se llama tras revocar permiso en la notificación");
  assert.equal(c.estadoActual().estado, "detenido");
  assert.match(res.motivo, /autorización explícita/);
});

test("un build nuevo no hereda identidad del anterior ni desorden con eventos tardíos", async () => {
  const r = crearRegistroDestinos();
  r.registrar({ id: "a", tipo: "apk-simulator", nombre: "A", capacidades: caps() });
  r.registrar({ id: "b", tipo: "apk-simulator", nombre: "B", capacidades: caps() });
  r.seleccionar("a");
  const llamadas = [];
  const c = crearControladorEjecucion({ registro: r, adaptadores: {
    a: { deployAndLaunch: async () => { llamadas.push("a"); return "run-a"; }, stop: async () => {} },
    b: { deployAndLaunch: async () => { llamadas.push("b"); return "run-b"; }, stop: async () => {} },
  } });
  c.preparar(artifact());
  assert.equal((await c.iniciar()).ok, true);
  assert.equal(c.estadoActual().destinoId, "a");
  assert.equal(c.estadoActual().runId, "run-a");
  await c.detener();

  r.seleccionar("b");
  c.preparar(artifact({ buildId: "b2" }));
  assert.equal(c.estadoActual().estado, "listo");
  assert.equal(c.estadoActual().destinoId, null, "la preparación reinicia la identidad fijada");
  assert.equal(c.estadoActual().runId, null);
  assert.equal(c.marcarDestinoDesconectado("a"), true);
  assert.equal(c.estadoActual().estado, "listo", "la desconexión tardía de A no afecta al build nuevo");
  assert.equal((await c.iniciar()).ok, true);
  assert.equal(c.estadoActual().estado, "ejecutando");
  assert.equal(c.estadoActual().destinoId, "b");
  assert.equal(c.estadoActual().runId, "run-b");
  assert.deepEqual(llamadas, ["a", "b"]);
  c.marcarDestinoDesconectado("a");
  assert.equal(c.estadoActual().estado, "ejecutando", "un evento de A no alcanza la ejecución B");
  assert.equal(c.estadoActual().destinoId, "b");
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
  const r3 = crearRegistroDestinos();
  r3.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim",
    capacidades: caps({ detener: false }) });
  r3.seleccionar("sim");
  let stopNoSoportado = 0;
  const c3 = crearControladorEjecucion({ registro: r3, adaptadores: { sim: {
    deployAndLaunch: async () => "run-x", stop: async () => { stopNoSoportado += 1; },
  } } });
  c3.preparar(artifact());
  await c3.iniciar();
  assert.equal((await c3.detener()).ok, true);
  assert.equal(stopNoSoportado, 0, "sin capacidad detener no se llama stop");

  const r4 = crearRegistroDestinos();
  r4.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r4.seleccionar("sim");
  let stopsConcurrentes = 0;
  const c4 = crearControladorEjecucion({ registro: r4, adaptadores: { sim: {
    deployAndLaunch: async () => "run-concurrente",
    stop: async () => { stopsConcurrentes += 1; await new Promise((ok) => setTimeout(ok, 1)); },
  } } });
  c4.preparar(artifact());
  await c4.iniciar();
  const dosDetener = await Promise.all([c4.detener(), c4.detener()]);
  assert.equal(dosDetener.filter((x) => x.ok).length, 1);
  assert.equal(stopsConcurrentes, 1, "dos detener concurrentes no llaman stop dos veces");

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
  assert.match((await c.iniciar()).motivo, /compilación/);
  c.marcarCompilando();
  assert.equal(c.estadoActual().estado, "compilando");
  assert.match((await c.iniciar()).motivo, /compilación/);
  c.marcarBuildFallido("falta android.jar");
  assert.equal(c.estadoActual().estado, "build-fallido");
  assert.match(c.estadoActual().error, /android\.jar/);
  assert.equal((await c.iniciar()).ok, false);
  assert.equal(llamado, 0, "un build fallido no instala el artefacto anterior");
  const mismoFallido = c.preparar(artifact());
  assert.equal(mismoFallido.estado, "build-fallido");
  assert.match(mismoFallido.motivo, /build fallido/);
  assert.equal(c.estadoActual().error, "", "un rechazo no arrastra el error anterior");
  const sdkBypass = c.marcarSdkListo();
  assert.equal(sdkBypass.estado, "build-fallido");
  assert.match(sdkBypass.motivo, /build fallido/);
  assert.equal((await c.iniciar()).ok, false);
  assert.equal(llamado, 0, "el bypass por marcarSdkListo no despliega el artefacto fallido");
  c.preparar(artifact({ buildId: "b2" }));
  assert.equal(c.estadoActual().estado, "listo");
  assert.equal((await c.iniciar()).ok, true);
  assert.equal(llamado, 1);
  await c.detener();
  c.preparar(null);
  assert.equal(c.estadoActual().estado, "sin-proyecto");
  assert.equal(c.estadoActual().artefacto, null);
  assert.equal(c.estadoActual().destinoId, null);
  assert.throws(() => crearControladorEjecucion({ registro: { seleccionado() {}, obtener() {} } }), /registro/);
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

  // Desconectar mientras `stop` espera conserva `desconectado` al volver de `detener`.
  const rD = crearRegistroDestinos();
  rD.registrar({ id: "usb-1", tipo: "physical", nombre: "A", capacidades: caps(), consentido: true });
  rD.seleccionar("usb-1");
  const stopD = diferido();
  const cD = crearControladorEjecucion({ registro: rD, adaptadores: {
    "usb-1": { deployAndLaunch: async () => "run-d", stop: async () => stopD.promesa },
  } });
  cD.preparar(artifact());
  await cD.iniciar();
  const deteniendoD = cD.detener();
  assert.equal(cD.marcarDestinoDesconectado("usb-1"), true);
  assert.equal(cD.estadoActual().estado, "desconectado");
  stopD.resolver();
  await deteniendoD;
  assert.equal(cD.estadoActual().estado, "desconectado");
  assert.equal(cD.estadoActual().motivo, "conexión perdida");

  // Consentimiento revocado durante el despliegue no termina ejecutando.
  const rC = crearRegistroDestinos();
  rC.registrar({ id: "usb-2", tipo: "physical", nombre: "B", capacidades: caps(), consentido: true });
  rC.seleccionar("usb-2");
  const dC = diferido();
  const cC = crearControladorEjecucion({ registro: rC, adaptadores: {
    "usb-2": { deployAndLaunch: async () => dC.promesa, stop: async () => {} },
  } });
  cC.preparar(artifact());
  const pC = cC.iniciar();
  rC.autorizar("usb-2", false);
  dC.resolver({ runId: "no-debe" });
  const resC = await pC;
  assert.equal(resC.ok, false);
  assert.equal(cC.estadoActual().estado, "detenido");

  // Rechazo tardío del adaptador tras detener no revive un error ni pisa el estado.
  const rR = crearRegistroDestinos();
  rR.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  rR.seleccionar("sim");
  const dR = diferido();
  const cR = crearControladorEjecucion({ registro: rR, adaptadores: {
    sim: { deployAndLaunch: async () => dR.promesa, stop: async () => {} },
  } });
  cR.preparar(artifact());
  const pR = cR.iniciar();
  await cR.detener();
  dR.rechazar(new Error("tarde"));
  assert.equal((await pR).ok, false);
  assert.equal(cR.estadoActual().estado, "detenido");
  assert.equal(cR.estadoActual().error, "");

  // Mientras `deteniendo` está activo no se inicia otra ejecución.
  const rQ = crearRegistroDestinos();
  rQ.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  rQ.seleccionar("sim");
  const stopQ = diferido();
  const cQ = crearControladorEjecucion({ registro: rQ, adaptadores: {
    sim: { deployAndLaunch: async () => "run-q", stop: async () => stopQ.promesa },
  } });
  cQ.preparar(artifact());
  await cQ.iniciar();
  const detQ = cQ.detener();
  assert.match((await cQ.iniciar()).motivo, /ejecución en curso/);
  stopQ.resolver();
  await detQ;

  // También una actualización directa del registro durante el despliegue invalida el inicio.
  const r2 = crearRegistroDestinos();
  r2.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r2.seleccionar("sim");
  const d2 = diferido();
  const c2 = crearControladorEjecucion({ registro: r2, adaptadores: {
    sim: { deployAndLaunch: async () => d2.promesa, stop: async () => {} },
  } });
  c2.preparar(artifact());
  const p2 = c2.iniciar();
  assert.equal(r2.actualizarEstado("sim", "desconectado"), true);
  d2.resolver({ runId: "tarde-2" });
  const res2 = await p2;
  assert.equal(res2.ok, false);
  assert.equal(c2.estadoActual().estado, "desconectado");
  assert.equal(c2.estadoActual().runId, null);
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

  const r2 = crearRegistroDestinos();
  r2.registrar({ id: "sim-lanza", tipo: "apk-simulator", nombre: "Lanza", capacidades: caps() });
  r2.seleccionar("sim-lanza");
  const c4 = crearControladorEjecucion({ registro: r2, adaptadores: {
    "sim-lanza": { deployAndLaunch: async () => "run-9", subscribeLogs: () => { throw new Error("roto"); } },
  } });
  c4.preparar(artifact());
  await c4.iniciar();
  const bajaRota = c4.suscribirRegistro(() => {});
  assert.equal(typeof bajaRota, "function");
  bajaRota();

  // Un observador que detiene al entrar en `desplegando` impide llamar al adaptador.
  const r3 = crearRegistroDestinos();
  r3.registrar({ id: "sim", tipo: "apk-simulator", nombre: "Sim", capacidades: caps() });
  r3.seleccionar("sim");
  let llamado = 0;
  let c5 = null;
  c5 = crearControladorEjecucion({ registro: r3, adaptadores: {
    sim: { deployAndLaunch: async () => { llamado += 1; return "r"; }, stop: async () => {} },
  } });
  c5.suscribir((vista) => { if (vista.estado === "desplegando") void c5.detener(); });
  c5.preparar(artifact());
  const resReentrante = await c5.iniciar();
  assert.equal(resReentrante.ok, false);
  assert.equal(llamado, 0);
  assert.equal(c5.estadoActual().estado, "detenido");
});

test("el contrato queda encadenado a npm test y CI", () => {
  const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
  assert.match(pkg.scripts.test, /node --test prueba-destinos-ejecucion\.mjs/);
  const workflow = readFileSync(new URL("./.github/workflows/test.yml", import.meta.url), "utf8");
  assert.match(workflow, /node --test prueba-destinos-ejecucion\.mjs/);
});
