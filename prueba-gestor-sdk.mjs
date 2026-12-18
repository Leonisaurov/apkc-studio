import test from "node:test";
import assert from "node:assert/strict";
import {
  CATALOGO_SDK, crearCatalogoSdk, crearSeleccionSdk, PLATAFORMAS_SDK,
} from "./catalogo-sdk.mjs";
import { crearGestorSdk, ESTADOS_INSTALACION } from "./gestor-sdk.mjs";

const g34 = CATALOGO_SDK.porId("google-34");
const a34 = CATALOGO_SDK.porId("apkc-34");
const a33 = CATALOGO_SDK.porId("apkc-33");
const g27 = CATALOGO_SDK.porId("google-27");

function archivo(descriptor, tipo = "canonica") {
  const ruta = tipo === "legacy"
    ? CATALOGO_SDK.rutaLegacy(descriptor)
    : CATALOGO_SDK.rutaCanonica(descriptor);
  return { ruta, bytes: descriptor.bytes, sha256: descriptor.sha256 };
}

test("listarApi expone filas por API con opciones, estados y cobertura honesta", () => {
  const gestor = crearGestorSdk();
  const filas = gestor.listarApi();
  assert.equal(Object.isFrozen(filas), true);
  assert.deepEqual(filas.map((f) => f.api), [27, 28, 29, 30, 31, 32, 33, 34, 35]);
  const fila34 = filas.find((f) => f.api === 34);
  assert.equal(fila34.codename, "14");
  assert.equal(fila34.paqueteOficial, PLATAFORMAS_SDK["34"].paquete);
  assert.deepEqual(fila34.opciones.map((o) => o.id).sort(), ["apkc-34", "google-34"]);
  assert.equal(Object.isFrozen(fila34), true);
  assert.equal(Object.isFrozen(fila34.opciones), true);
  for (const opcion of fila34.opciones) {
    assert.equal(Object.isFrozen(opcion), true);
    assert.equal(ESTADOS_INSTALACION.includes(opcion.estado), true);
    assert.equal(opcion.estado, "ausente");
    assert.equal(opcion.requierePreparacion, false);
    assert.match(opcion.sha256, /^[0-9a-f]{64}$/);
    assert.ok(opcion.licencia.length > 0);
    assert.ok(opcion.fuente.length > 0);
    assert.equal(["oficial", "parcial", "no-medida"].includes(opcion.cobertura.estado), true);
    assert.equal(Object.hasOwn(opcion, "soporteCompleto"), false);
  }
  assert.equal(fila34.opciones.find((o) => o.id === "google-34").cobertura.estado, "oficial");
  assert.equal(fila34.opciones.find((o) => o.id === "apkc-34").cobertura.estado, "parcial");
  const fila35 = filas.find((f) => f.api === 35);
  assert.deepEqual(fila35.opciones.map((o) => o.id), ["google-35"]);
  assert.equal(fila35.opciones.every((o) => o.estado === "ausente"), true);
});

test("estadoDescriptor distingue canónica, legacy, inválida, conflicto y ausente", () => {
  const archivos = [
    archivo(g34, "canonica"),
    archivo(a33, "legacy"),
    { ruta: CATALOGO_SDK.rutaCanonica(g27), bytes: g27.bytes, sha256: "1".repeat(64) },
    { ruta: CATALOGO_SDK.rutaCanonica(a34), bytes: a34.bytes, sha256: "2".repeat(64) },
    { ruta: CATALOGO_SDK.rutaCanonica(a34), bytes: a34.bytes + 1, sha256: "3".repeat(64) },
  ];
  const gestor = crearGestorSdk({ archivos });
  assert.equal(gestor.estadoDescriptor("google-34").estado, "canonica");
  assert.equal(gestor.estadoDescriptor(g34).rutaInstalada, CATALOGO_SDK.rutaCanonica(g34));
  assert.equal(gestor.estadoDescriptor("google-34").preparacion.accion, "reutilizar");

  const legado = gestor.estadoDescriptor("apkc-33");
  assert.equal(legado.estado, "legacy");
  assert.equal(legado.rutaInstalada, CATALOGO_SDK.rutaLegacy(a33));
  assert.equal(legado.preparacion.accion, "migrar");
  assert.equal(Object.isFrozen(legado), true);

  const invalido = gestor.estadoDescriptor("google-27");
  assert.equal(invalido.estado, "invalida");
  assert.equal(invalido.invalidas.length, 1);
  assert.equal(invalido.rutaInstalada, null);

  const conflicto = gestor.estadoDescriptor("apkc-34");
  assert.equal(conflicto.estado, "conflicto");
  assert.equal(conflicto.conflictos.length >= 1, true);

  assert.equal(gestor.estadoDescriptor("google-29").estado, "ausente");
  assert.throws(() => gestor.estadoDescriptor("no-existe"), /Descriptor SDK desconocido/);

  const fila = gestor.listarApi().find((f) => f.api === 34);
  const opcionLegacy = gestor.listarApi().find((f) => f.api === 33)
    .opciones.find((o) => o.id === "apkc-33");
  assert.equal(opcionLegacy.estado, "legacy");
  assert.equal(opcionLegacy.rutaInstalada, CATALOGO_SDK.rutaLegacy(a33));
  assert.equal(fila.opciones.find((o) => o.id === "apkc-34").estado, "conflicto");

  const reutilizar = gestor.planificarAccion({ api: 34, proveedor: "google" });
  assert.equal(reutilizar.accion, "reutilizar");
  assert.equal(reutilizar.instalado, true);
  assert.equal(reutilizar.permiteCompilar, true);
  assert.equal(reutilizar.requierePreparacion, false);
  assert.equal(reutilizar.mutaProyecto, false);
  assert.equal(reutilizar.cambiaTargetSdk, false);

  const migrar = gestor.planificarAccion({ api: 33, proveedor: "apkc" });
  assert.equal(migrar.accion, "migrar");
  assert.equal(migrar.requierePreparacion, true);
  assert.equal(migrar.permiteCompilar, true);
  assert.equal(migrar.rutaOrigen, CATALOGO_SDK.rutaLegacy(a33));
  assert.equal(migrar.reemplazar, false);

  const enConflicto = gestor.planificarAccion({ api: 34, proveedor: "apkc" });
  assert.equal(enConflicto.ok, false);
  assert.equal(enConflicto.accion, "conflicto");
  assert.equal(enConflicto.conflictos.length >= 1, true);
  assert.equal(enConflicto.mutaProyecto, false);

  const invalidoGoogle = gestor.planificarAccion({ api: 27, proveedor: "google" });
  assert.equal(invalidoGoogle.ok, false);
  assert.equal(invalidoGoogle.accion, "pedir-consentimiento-google");
  assert.equal(invalidoGoogle.archivoInvalido, true);
  assert.equal(invalidoGoogle.reemplazarInvalido, true);
  assert.equal(invalidoGoogle.invalidas.length, 1);
});

test("Google exige consentimiento y luego ofrece enlace oficial e importación validada", () => {
  const gestor = crearGestorSdk();
  const sin = gestor.planificarAccion({ api: 34, proveedor: "google" });
  assert.equal(sin.ok, false);
  assert.equal(sin.accion, "pedir-consentimiento-google");
  assert.equal(sin.requiereConsentimiento, true);
  assert.equal(sin.consentimientoGoogle, false);
  assert.equal(sin.descargaAutomatica, false);
  assert.equal(sin.importarCon, null);
  assert.equal(sin.enlaceTerminos, "https://developer.android.com/studio/terms");
  assert.equal(sin.mutaProyecto, false);
  assert.equal(sin.cambiaTargetSdk, false);

  const con = gestor.planificarAccion({ api: 34, proveedor: "google", consentimientoGoogle: true });
  assert.equal(con.ok, true);
  assert.equal(con.accion, "descargar-oficial-e-importar");
  assert.equal(con.requiereConsentimiento, false);
  assert.equal(con.consentimientoGoogle, true);
  assert.equal(con.url, g34.fuente);
  assert.equal(con.importarCon, "android-jar");
  assert.equal(con.metodo, "enlace-externo-e-importacion");
  assert.equal(con.sha256, g34.sha256);
  assert.equal(con.bytes, g34.bytes);
  assert.equal(con.descargaAutomatica, false);
  assert.equal(con.mutaProyecto, false);
  assert.equal(con.cambiaTargetSdk, false);
  assert.match(con.motivo, /descarga el paquete oficial/);
});

test("APKC propio no inventa descargas: guía real e importación por archivo", () => {
  const gestor = crearGestorSdk();
  const plan = gestor.planificarAccion({ api: 27, proveedor: "apkc" });
  assert.equal(plan.ok, true);
  assert.equal(plan.accion, "importar-jar-propio");
  assert.equal(plan.importarCon, "android-jar");
  assert.equal(plan.guia, PLATAFORMAS_SDK["27"].guia);
  assert.equal(Object.hasOwn(plan, "url"), false);
  assert.equal(Object.hasOwn(plan, "urlDescarga"), false);
  assert.equal(plan.descargaAutomatica, false);
  assert.equal(plan.cobertura.estado, "parcial");
  assert.match(plan.motivo, /No hay descarga automática/);
  assert.match(plan.motivo, /parcial/);
  assert.equal(plan.sha256, CATALOGO_SDK.porId("apkc-27").sha256);
  assert.equal(plan.mutaProyecto, false);

  const plan34 = gestor.planificarAccion({ api: 34, proveedor: "apkc" });
  assert.equal(plan34.accion, "importar-jar-propio");
  assert.equal(plan34.guia, null);
  assert.match(plan34.motivo, /stub AOSP parcial/);

  assert.throws(() => gestor.planificarAccion({ api: 35, proveedor: "apkc" }),
    /No hay JAR de apkc para API 35/);
  assert.throws(() => gestor.planificarAccion({ api: 34, proveedor: "otro" }), /google o apkc/);
  assert.throws(() => gestor.planificarAccion({ api: 34, proveedor: "google", extra: true }),
    /Opción desconocida/);
  assert.throws(() => gestor.planificarAccion({ api: 0, proveedor: "google" }), TypeError);

  const invalido = crearGestorSdk({
    archivos: [{ ruta: CATALOGO_SDK.rutaCanonica(a34), bytes: a34.bytes, sha256: "4".repeat(64) }],
  });
  const reparar = invalido.planificarAccion({ api: 34, proveedor: "apkc" });
  assert.equal(reparar.accion, "importar-jar-propio");
  assert.equal(reparar.archivoInvalido, true);
  assert.equal(reparar.reemplazarInvalido, true);
  assert.match(reparar.motivo, /archivo inválido/);

  // Un inválido solo en el alias legacy no se reemplaza: la copia válida va a la canónica.
  const invalidoLegacy = crearGestorSdk({
    archivos: [{
      ruta: CATALOGO_SDK.rutaLegacy(g27),
      bytes: g27.bytes,
      sha256: "5".repeat(64),
    }],
  });
  const estadoLegacy = invalidoLegacy.estadoDescriptor("google-27");
  assert.equal(estadoLegacy.estado, "invalida");
  assert.equal(estadoLegacy.preparacion.accion, "escribir");
  assert.equal(estadoLegacy.preparacion.reemplazar, false);
  const planLegacy = invalidoLegacy.planificarAccion({ api: 27, proveedor: "google" });
  assert.equal(planLegacy.accion, "pedir-consentimiento-google");
  assert.equal(planLegacy.reemplazarInvalido, false);
  assert.equal(planLegacy.invalidas[0].ruta, CATALOGO_SDK.rutaLegacy(g27));
  assert.match(planLegacy.motivo, /ruta legacy/);
  assert.match(planLegacy.motivo, /sin borrarlo/);
});

test("con varias revisiones exige revisión explícita y no elige por azar", () => {
  const r2 = {
    ...g34,
    id: "google-34-r2",
    revision: "platform-34-ext7_r04.zip",
    bytes: g34.bytes + 1,
    sha256: "f".repeat(64),
    fuente: "https://dl.google.com/android/repository/platform-34-ext7_r04.zip",
  };
  const catalogo = crearCatalogoSdk({ descriptores: [g34, r2], plataformas: PLATAFORMAS_SDK });
  const gestor = crearGestorSdk({ catalogo });
  assert.throws(() => gestor.planificarAccion({ api: 34, proveedor: "google" }),
    /varias revisiones.*elige revision/);
  assert.throws(() => gestor.planificarAccion({
    api: 34, proveedor: "google", revision: "no-existe",
  }), /No hay JAR de google para API 34 con revisión no-existe/);
  const original = gestor.planificarAccion({ api: 34, proveedor: "google", revision: g34.revision });
  assert.equal(original.revision, g34.revision);
  assert.equal(original.sha256, g34.sha256);
  const segunda = gestor.planificarAccion({
    api: 34, proveedor: "google", revision: r2.revision, consentimientoGoogle: true,
  });
  assert.equal(segunda.revision, r2.revision);
  assert.equal(segunda.url, r2.fuente);
  const fila34 = gestor.listarApi().find((f) => f.api === 34);
  assert.deepEqual(fila34.opciones.map((o) => o.id).sort(), ["google-34", "google-34-r2"]);
});

test("evaluarPreflight no muta ajustes y pide selección o acción honesta", () => {
  const gestor = crearGestorSdk();
  const sinSeleccion = gestor.evaluarPreflight({ api: 34, minSdk: 21, targetSdk: 34 });
  assert.equal(sinSeleccion.ok, false);
  assert.equal(sinSeleccion.listo, false);
  assert.equal(sinSeleccion.mutaProyecto, false);
  assert.equal(sinSeleccion.cambiaTargetSdk, false);
  assert.equal(sinSeleccion.accion.tipo, "elegir-sdk");
  assert.deepEqual(sinSeleccion.accion.opciones.map((o) => o.descriptorId).sort(),
    ["apkc-34", "google-34"]);
  assert.equal(Object.isFrozen(sinSeleccion.accion.opciones), true);

  const malLimite = gestor.evaluarPreflight({ api: 33, minSdk: 21, targetSdk: 34 });
  assert.equal(malLimite.ok, false);
  assert.equal(malLimite.accion.tipo, "corregir-ajustes");
  assert.match(malLimite.motivo, /compileSdk no puede ser menor que targetSdk/);
  const malMin = gestor.evaluarPreflight({ api: 34, minSdk: 35, targetSdk: 34 });
  assert.equal(malMin.ok, false);
  assert.match(malMin.motivo, /targetSdk no puede ser menor que minSdk/);
  assert.throws(() => gestor.evaluarPreflight({ api: "34x", minSdk: 21, targetSdk: 34 }), TypeError);
  assert.throws(() => gestor.evaluarPreflight({ api: 34, minSdk: -1, targetSdk: 34 }), TypeError);

  const seleccion = Object.freeze(crearSeleccionSdk({
    proyectoId: "/proyecto", descriptorId: "google-34",
    compileSdk: 34, minSdk: 21, targetSdk: 34,
  }));
  const conJar = crearGestorSdk({ archivos: [archivo(g34, "canonica")] });
  const listo = conJar.evaluarPreflight({ api: 34, minSdk: 21, targetSdk: 34, seleccion });
  assert.equal(listo.ok, true);
  assert.equal(listo.listo, true);
  assert.equal(listo.estadoInstalacion, "canonica");
  assert.equal(listo.descriptor.id, "google-34");
  assert.equal(listo.seleccion.rutaCanonica, CATALOGO_SDK.rutaCanonica(g34));
  assert.equal(listo.accion.tipo, "compilar");
  assert.equal(listo.accion.permiteCompilar, true);
  assert.equal(listo.accion.requierePreparacion, false);
  assert.equal(listo.mutaProyecto, false);
  assert.equal(listo.cambiaTargetSdk, false);

  const conLegacy = crearGestorSdk({ archivos: [archivo(a33, "legacy")] });
  const sel33 = crearSeleccionSdk({
    proyectoId: "/proyecto", descriptorId: "apkc-33",
    compileSdk: 33, minSdk: 21, targetSdk: 33,
  });
  const listoLegacy = conLegacy.evaluarPreflight({
    api: 33, minSdk: 21, targetSdk: 33, seleccion: sel33,
  });
  assert.equal(listoLegacy.ok, true);
  assert.equal(listoLegacy.estadoInstalacion, "legacy");
  assert.equal(listoLegacy.accion.tipo, "compilar");
  assert.equal(listoLegacy.accion.requierePreparacion, true);

  const sinJar = gestor.evaluarPreflight({ api: 34, minSdk: 21, targetSdk: 34, seleccion });
  assert.equal(sinJar.ok, false);
  assert.equal(sinJar.listo, false);
  assert.equal(sinJar.seleccion.descriptorId, "google-34");
  assert.equal(sinJar.accion.tipo, "pedir-consentimiento-google");
  assert.equal(sinJar.accion.requiereConsentimiento, true);
  const sinJarConsentido = gestor.evaluarPreflight({
    api: 34, minSdk: 21, targetSdk: 34, seleccion, consentimientoGoogle: true,
  });
  assert.equal(sinJarConsentido.accion.tipo, "descargar-oficial-e-importar");
  assert.equal(sinJarConsentido.accion.url, g34.fuente);

  const apiDistinta = gestor.evaluarPreflight({
    api: 33, minSdk: 21, targetSdk: 33, seleccion,
  });
  assert.equal(apiDistinta.ok, false);
  assert.equal(apiDistinta.accion.tipo, "reseleccionar-sdk");
  assert.match(apiDistinta.motivo, /no corresponde a compileSdk 33/);

  const selObsoleta = crearSeleccionSdk({
    proyectoId: "/proyecto", descriptorId: "google-34",
    compileSdk: 34, minSdk: 21, targetSdk: 30,
  });
  const conJarObsoleta = conJar.evaluarPreflight({
    api: 34, minSdk: 21, targetSdk: 34, seleccion: selObsoleta,
  });
  assert.equal(conJarObsoleta.ok, false);
  assert.equal(conJarObsoleta.listo, false);
  assert.equal(conJarObsoleta.accion.tipo, "reseleccionar-sdk");
  assert.match(conJarObsoleta.motivo, /targetSdk 30.*targetSdk 34/);
  assert.equal(conJarObsoleta.cambiaTargetSdk, false);

  const manipulada = Object.freeze({ ...seleccion, sha256: "0".repeat(64) });
  const rota = gestor.evaluarPreflight({ api: 34, minSdk: 21, targetSdk: 34, seleccion: manipulada });
  assert.equal(rota.ok, false);
  assert.equal(rota.accion.tipo, "reseleccionar-sdk");
  assert.match(rota.motivo, /no es válida/);
});

test("el gestor no muta entradas congeladas y devuelve resultados inmutables", () => {
  const archivos = Object.freeze([Object.freeze(archivo(g34, "canonica"))]);
  const seleccion = Object.freeze(crearSeleccionSdk({
    proyectoId: "/proyecto", descriptorId: "google-34",
    compileSdk: 34, minSdk: 21, targetSdk: 34,
  }));
  const gestor = crearGestorSdk({ archivos });
  assert.equal(Object.isFrozen(gestor.inventario), true);
  const plan = gestor.planificarAccion({ api: 34, proveedor: "google" });
  assert.equal(Object.isFrozen(plan), true);
  const pre = gestor.evaluarPreflight({ api: 34, minSdk: 21, targetSdk: 34, seleccion });
  assert.equal(Object.isFrozen(pre), true);
  assert.equal(Object.isFrozen(pre.accion), true);
  assert.equal(pre.cambiaTargetSdk, false);
  assert.equal(archivos.length, 1);
  assert.equal(archivos[0].ruta, CATALOGO_SDK.rutaCanonica(g34));
  assert.equal(seleccion.compileSdk, 34);
  assert.throws(() => crearGestorSdk({ archivos: "no-lista" }), /archivos debe ser una lista/);
  assert.throws(() => crearGestorSdk({ catalogo: {} }), /catálogo SDK inválido/);
});

test("el gestor usa una instantánea de archivos y no cambia si el arreglo se muta después", () => {
  const archivos = [archivo(g34, "canonica")];
  const gestor = crearGestorSdk({ archivos });
  archivos[0].sha256 = "0".repeat(64);
  archivos.push(archivo(a33, "canonica"));
  assert.equal(gestor.estadoDescriptor("google-34").estado, "canonica");
  assert.equal(gestor.estadoDescriptor("google-34").preparacion.accion, "reutilizar");
  assert.equal(gestor.planificarAccion({ api: 34, proveedor: "google" }).accion, "reutilizar");
  assert.equal(gestor.estadoDescriptor("apkc-33").estado, "ausente");
  assert.equal(gestor.inventario.canonicas.length, 1);

  const vacio = [];
  const gestorVacio = crearGestorSdk({ archivos: vacio });
  vacio.push(archivo(g34, "canonica"));
  assert.equal(gestorVacio.estadoDescriptor("google-34").estado, "ausente");
  assert.equal(gestorVacio.planificarAccion({ api: 34, proveedor: "google" }).accion,
    "pedir-consentimiento-google");
  assert.equal(gestorVacio.inventario.canonicas.length, 0);
});
