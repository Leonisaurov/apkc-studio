import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  TIPOS_BUILD, FASES_BUILD, crearSolicitudBuild, identidadSolicitud,
  argvDeSolicitud, redactarArgv, ultimaLineaDeSalida, crearEjecucionBuild, crearArtefactoBuild,
  coincideArtefacto, verificarArtefactoBuild, prepararPublicacionBuild, sellarArtefactoBuild,
  resultadoTerminadoOk, capturarArtefactoBuild, veredictoVerificacionValido,
  ejecutarAccionSobreArtefacto, ejecutarVerificacionTemporal,
} from "./servicio-build.mjs";
import { guardarUltimaApk } from "./ultima-apk.js";
import * as pestana from "./pestana.js";

const base = (extra = {}) => ({
  proyecto: "/proyecto",
  tipo: "debug",
  sdk: { api: 33, codename: "13", ruta: "/sdk/android-33.jar" },
  keystore: { ruta: "/sdk/debug.keystore", alias: "androiddebugkey" },
  ...extra,
});

test("argv de debug caracteriza exactamente el build actual con --inc y v4", () => {
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  assert.deepEqual(argvDeSolicitud(s, { storepass: "android" }), [
    "build", "--inc", "--linker", "go", "--compiler", "go",
    "--android-jar", "/sdk/android-33.jar", "--sdk-version", "33", "--codename", "13",
    "--keystore", "/sdk/debug.keystore", "--storepass", "android",
    "--keyalias", "androiddebugkey", "--v4=true",
  ]);
  assert.equal(s.incremental, true);
  assert.equal(s.v4, true);
});

test("argv de release conserva orden, incremental false y v4 false", () => {
  const s = crearSolicitudBuild(base({
    tipo: "release",
    sdk: { api: 32, codename: "12.1", ruta: "/sdk/android-32.jar" },
    keystore: { ruta: "/sdk/release.keystore", alias: "release" },
    incremental: false, v4: false,
  }));
  assert.deepEqual(argvDeSolicitud(s, { storepass: "secreto" }), [
    "build", "--linker", "go", "--compiler", "go",
    "--android-jar", "/sdk/android-32.jar", "--sdk-version", "32", "--codename", "12.1",
    "--keystore", "/sdk/release.keystore", "--storepass", "secreto",
    "--keyalias", "release", "--v4=false",
  ]);
  assert.deepEqual(TIPOS_BUILD, ["debug", "release"]);
});

test("la instantánea es inmutable, ordena documentos/dependencias y no guarda contraseña", () => {
  const s = crearSolicitudBuild(base({
    tipo: "debug", revisionProyecto: "r7",
    keystore: { ruta: "/sdk/debug.keystore", alias: "androiddebugkey", pass: "no-debe-copiarse" },
    documentos: [
      { ruta: "/proyecto/res/layout/main.xml", revision: "rev-b" },
      { ruta: "/proyecto/src/MainActivity.java", revision: "rev-a" },
    ],
    dependencias: ["maven:androidx.core:1.0.0", { sha256: "abc", ruta: "/deps/x.jar" }],
    destino: { tipo: "apk-simulator", id: "local", extra: "ignorado" },
  }));
  assert.equal(Object.isFrozen(s), true);
  assert.equal(Object.isFrozen(s.sdk), true);
  assert.equal(Object.isFrozen(s.documentos), true);
  assert.equal(Object.isFrozen(s.documentos[0]), true);
  assert.equal(Object.isFrozen(s.dependencias[1]), true);
  assert.deepEqual(s.documentos.map((d) => d.ruta),
    ["/proyecto/res/layout/main.xml", "/proyecto/src/MainActivity.java"]);
  assert.equal(s.dependencias.length, 2);
  assert.equal(s.keystore.alias, "androiddebugkey");
  assert.equal(JSON.stringify(s).includes("no-debe-copiarse"), false);
  assert.deepEqual(s.destino, { tipo: "apk-simulator", id: "local" });
  assert.equal(identidadSolicitud(s), s.id);
  assert.match(s.id, /^b1-[0-9a-f]{16}$/);
});

test("la identidad cambia con cada entrada del build y no con secretos ajenos", () => {
  const conDefaults = (extra = {}) => ({
    tipo: "debug",
    documentos: [{ ruta: "/proyecto/MainActivity.java", revision: "r1" }],
    dependencias: ["dep:a"],
    destino: { tipo: "apk-simulator", id: "local" },
    ...extra,
  });
  const baseS = crearSolicitudBuild(base(conDefaults()));
  const cambios = [
    { tipo: "release" },
    { proyecto: "/otro" },
    { revisionProyecto: "r2" },
    { sdk: { api: 34, codename: "14", ruta: "/sdk/android.jar" } },
    { sdk: { api: 33, codename: "13", ruta: "/sdk/otro.jar" } },
    { keystore: { ruta: "/sdk/release.keystore", alias: "androiddebugkey" } },
    { keystore: { ruta: "/sdk/debug.keystore", alias: "otro" } },
    { incremental: false },
    { v4: false },
    { documentos: [{ ruta: "/proyecto/MainActivity.java", revision: "r2" }] },
    { dependencias: ["dep:b"] },
    { destino: { tipo: "dispositivo", id: "usb-1" } },
  ];
  for (const extra of cambios) {
    const otra = crearSolicitudBuild(base(conDefaults(extra)));
    assert.notEqual(otra.id, baseS.id, JSON.stringify(extra));
  }
  const conSecreto = crearSolicitudBuild(base(conDefaults({
    keystore: { ruta: "/sdk/debug.keystore", alias: "androiddebugkey", pass: "otro" },
  })));
  assert.equal(conSecreto.id, baseS.id);
});

test("valida entradas y rechaza rutas que escapan o tipos inválidos", () => {
  assert.throws(() => crearSolicitudBuild(base({ tipo: "verify" })), /tipo de build/);
  assert.throws(() => crearSolicitudBuild(base({ tipo: undefined })), /tipo de build/);
  assert.throws(() => crearSolicitudBuild(base({ proyecto: "/proyecto/../otro" })), /\.\./);
  assert.throws(() => crearSolicitudBuild(base({ proyecto: "relativo" })), /absoluta/);
  assert.throws(() => crearSolicitudBuild(base({ sdk: { api: "x", codename: "13", ruta: "/sdk/a.jar" } })), /número de API/);
  assert.throws(() => crearSolicitudBuild(base({ incremental: "sí" })), /booleano/);
  assert.throws(() => crearSolicitudBuild(base({
    documentos: [{ ruta: "/proyecto/a" }, { ruta: "/proyecto/a" }],
  })), /duplicado/);
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  assert.throws(() => argvDeSolicitud(s, {}), /storepass/);
  assert.throws(() => identidadSolicitud({ id: "inventada" }), /inválida/);
  assert.throws(() => argvDeSolicitud({ ...s, tipo: "release" }, { storepass: "android" }), /inválida/);
});

test("las dependencias solo admiten datos planos y no contaminan prototipos", () => {
  const conProto = JSON.parse('{"__proto__":{"malo":1},"ruta":"/deps/x.jar"}');
  const s = crearSolicitudBuild(base({ dependencias: [conProto] }));
  assert.equal(Object.getPrototypeOf(s.dependencias[0]), Object.prototype);
  assert.equal(Object.hasOwn(s.dependencias[0], "__proto__"), true);
  assert.equal(JSON.stringify(s.dependencias).includes('"__proto__"'), true);
  assert.equal(({}).malo, undefined);
  assert.throws(() => crearSolicitudBuild(base({ dependencias: [new Map()] })), /objeto plano/);
  assert.throws(() => crearSolicitudBuild(base({ dependencias: [new Date()] })), /objeto plano/);
  assert.throws(() => crearSolicitudBuild(base({ dependencias: [new Uint8Array(2)] })), /objeto plano/);
});

test("redactarArgv oculta credenciales, conserva --out tras --old-storepass=valor y no muta argv", () => {
  const argv = ["sign", "--keystore", "/ks.p12", "--storepass", "saludo", "--keyalias", "k",
    "--old-storepass=anterior", "--out", "/salida.apk"];
  const copia = argv.slice();
  const redactado = redactarArgv(argv);
  assert.deepEqual(redactado, ["sign", "--keystore", "/ks.p12", "--storepass", "***", "--keyalias", "k",
    "--old-storepass=***", "--out", "/salida.apk"]);
  assert.deepEqual(argv, copia);
  assert.deepEqual(redactarArgv(["--storepass", "-clave-rara"]), ["--storepass", "***"]);
  assert.deepEqual(redactarArgv(["--storepass=clave", "--keyalias", "androiddebugkey"]),
    ["--storepass=***", "--keyalias", "androiddebugkey"]);
});

test("ultimaLineaDeSalida limpia ANSI, ignora vacías y acota la longitud", () => {
  assert.equal(ultimaLineaDeSalida("\u001b[31m[build] compilando\u001b[0m\n"), "[build] compilando");
  assert.equal(ultimaLineaDeSalida("uno\n\n dos \n"), "dos");
  assert.equal(ultimaLineaDeSalida(""), "");
  assert.equal(ultimaLineaDeSalida(null), "");
  assert.equal(ultimaLineaDeSalida("x".repeat(100)).length, 70);
  assert.equal(ultimaLineaDeSalida("x".repeat(100), 5), "xxxxx");
  assert.equal(ultimaLineaDeSalida("[a] uno\n[b] dos", 20), "[b] dos");
});

test("las fases avanzan en orden, la salida UTF-16 queda bien formada y cancelar detiene", () => {
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  const e = crearEjecucionBuild(s, { limiteSalida: 20 });
  assert.equal(e.estado().fase, "preparando");
  assert.equal(e.puedeContinuar(), true);
  e.avanzar("guardando");
  e.avanzar("compilando");
  e.avanzar("compilando");
  assert.throws(() => e.avanzar("publicando"), /orden/);
  assert.throws(() => e.avanzar("guardando"), /retroceder/);
  assert.throws(() => e.avanzar("inventada"), /desconocida/);
  assert.equal(e.registrarSalida("12345678901234567890").salida.length, 20);
  assert.equal(e.registrarSalida("XYZ").salida, "45678901234567890XYZ");
  const utf1 = crearEjecucionBuild(s, { limiteSalida: 1 });
  assert.equal(utf1.registrarSalida("😀").salida.isWellFormed(), true);
  assert.equal(utf1.estado().salida, "");
  const utf2 = crearEjecucionBuild(s, { limiteSalida: 2 });
  assert.equal(utf2.registrarSalida("a😀").salida, "😀");
  assert.equal(utf2.estado().salida.isWellFormed(), true);
  assert.equal(e.cancelar("lo pidió la persona"), true);
  assert.equal(e.cancelar("otra vez"), false);
  const estado = e.estado();
  assert.equal(estado.fase, "cancelado");
  assert.equal(estado.cancelado, true);
  assert.equal(estado.terminal, true);
  assert.equal(e.puedeContinuar(), false);
  assert.throws(() => e.avanzar("verificando"), /terminó/);
  assert.equal(e.terminar({ codigo: 0 }).fase, "cancelado");
  assert.deepEqual(FASES_BUILD, ["preparando", "guardando", "compilando", "verificando", "publicando"]);
});

test("terminar distingue fallo, éxito, fases incompletas y artefactos forjados", async () => {
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  const e = crearEjecucionBuild(s);
  const fallo = e.terminar({ codigo: 2, error: "falta android.jar" });
  assert.equal(fallo.fase, "fallido");
  assert.equal(fallo.codigo, 2);
  assert.equal(fallo.error, "falta android.jar");
  assert.equal(fallo.artefacto, null);

  const bytes = new TextEncoder().encode("hola");
  const artefacto = await crearArtefactoBuild(s, { ruta: "/proyecto/build/app.apk", bytes });
  const esperado = createHash("sha256").update(bytes).digest("hex");
  assert.equal(artefacto.sha256, esperado);
  assert.equal(artefacto.bytes, 4);
  assert.equal(artefacto.solicitud, s.id);
  assert.equal(coincideArtefacto(artefacto, s), true);
  const otra = crearSolicitudBuild(base({ tipo: "debug", revisionProyecto: "r2" }));
  assert.equal(coincideArtefacto(artefacto, otra), false);
  assert.equal(coincideArtefacto({ ...artefacto, sha256: "no-es-sha" }, s), false);
  assert.equal(coincideArtefacto({ ...artefacto }, s), false, "una copia plana no conserva el sello");
  assert.equal(await verificarArtefactoBuild(s, { ...artefacto }, bytes), true);
  assert.equal(await verificarArtefactoBuild(s, artefacto, new TextEncoder().encode("otra")), false);

  const temprana = crearEjecucionBuild(s);
  assert.throws(() => temprana.terminar({ codigo: 0, artefacto }), /publicando/);
  assert.equal(temprana.estado().terminal, false);
  assert.equal(temprana.estado().fase, "preparando");

  const avanzarHastaPublicar = (ejecucion) => {
    for (const fase of ["guardando", "compilando", "verificando", "publicando"]) ejecucion.avanzar(fase);
    return ejecucion;
  };
  const sinArtefacto = avanzarHastaPublicar(crearEjecucionBuild(s));
  assert.throws(() => sinArtefacto.terminar({ codigo: 0 }), /no pertenece/);
  assert.equal(sinArtefacto.estado().terminal, false);
  const forjado = { solicitud: s.id, ruta: "/proyecto/build/app.apk", bytes: 4, sha256: esperado };
  assert.throws(() => avanzarHastaPublicar(crearEjecucionBuild(s)).terminar({ codigo: 0, artefacto: forjado }),
    /no pertenece/);
  const ok = avanzarHastaPublicar(crearEjecucionBuild(s));
  const fin = ok.terminar({ codigo: 0, artefacto });
  assert.equal(fin.fase, "completado");
  assert.equal(fin.artefacto.sha256, esperado);
  assert.throws(() => avanzarHastaPublicar(crearEjecucionBuild(s))
    .terminar({ codigo: 0, artefacto: { ...artefacto, solicitud: otra.id } }), /no pertenece/);
});

test("sellarArtefactoBuild sella solo si sigue activo y deja la ejecución fallida o cancelada", async () => {
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  const bytes = new TextEncoder().encode("apk");
  const hastaPublicar = () => {
    const e = crearEjecucionBuild(s);
    for (const fase of ["guardando", "compilando", "verificando", "publicando"]) e.avanzar(fase);
    return e;
  };
  const e1 = hastaPublicar();
  const art = await sellarArtefactoBuild(e1, s, {
    ruta: "/proyecto/build/app.apk", leerBytes: async () => bytes,
  });
  assert.equal(e1.estado().fase, "completado");
  assert.equal(e1.estado().artefacto, art);
  assert.equal(coincideArtefacto(art, s), true);

  const e2 = hastaPublicar();
  e2.cancelar("durante verify");
  let leidoTrasCancelar = false;
  assert.equal(await sellarArtefactoBuild(e2, s, {
    ruta: "/proyecto/build/app.apk",
    leerBytes: async () => { leidoTrasCancelar = true; throw new Error("no se debe leer"); },
  }), null);
  assert.equal(leidoTrasCancelar, false, "si ya está cancelado no se leen los bytes");
  assert.equal(e2.estado().fase, "cancelado");
  assert.equal(e2.estado().artefacto, null);

  const e3 = hastaPublicar();
  assert.equal(await sellarArtefactoBuild(e3, s, {
    ruta: "/proyecto/build/app.apk",
    leerBytes: async () => { e3.cancelar("a mitad de lectura"); return bytes; },
  }), null);
  assert.equal(e3.estado().fase, "cancelado");
  assert.equal(e3.estado().artefacto, null);

  const e4 = hastaPublicar();
  assert.equal(await sellarArtefactoBuild(e4, s, {
    ruta: "/proyecto/build/app.apk", leerBytes: async () => new Uint8Array(),
  }), null);
  assert.equal(e4.estado().fase, "fallido");
  assert.equal(e4.estado().codigo, 1);
  assert.match(e4.estado().error, /no se pudo identificar el artefacto/);

  const e5 = hastaPublicar();
  assert.equal(await sellarArtefactoBuild(e5, s, {
    ruta: "/proyecto/build/app.apk", leerBytes: async () => { throw new Error("OPFS caído"); },
  }), null);
  assert.equal(e5.estado().fase, "fallido");
  assert.match(e5.estado().error, /OPFS caído/);
  assert.equal(await sellarArtefactoBuild(null, s, { ruta: "/x", leerBytes: async () => bytes }), null);

  const e6 = hastaPublicar();
  const trasHash = await sellarArtefactoBuild(e6, s, {
    ruta: "/proyecto/build/app.apk",
    leerBytes: async () => bytes,
    crearArtefacto: async (solicitud, datos) => {
      const artefacto = await crearArtefactoBuild(solicitud, datos);
      e6.cancelar("tras esperar hash");
      return artefacto;
    },
  });
  assert.equal(trasHash, null);
  assert.equal(e6.estado().fase, "cancelado");
  assert.equal(e6.estado().artefacto, null);
});

test("prepararPublicacionBuild exige verificación 0, v2 y v4 si corresponde, antes de publicar", async () => {
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  const enVerificando = () => {
    const e = crearEjecucionBuild(s);
    e.avanzar("guardando");
    e.avanzar("compilando");
    return e;
  };
  const v2 = "v2 (APK Signature Scheme v2): ok — 7 entradas";
  const v4 = "v4 (APK Signature Scheme v4): ok — árbol de verity";
  const okV2 = { tipo: "terminado", codigo: 0, consola: v2 };
  const okV2V4 = { tipo: "terminado", codigo: 0, consola: v2 + "\n" + v4 };
  assert.equal(veredictoVerificacionValido(okV2), true);
  assert.equal(veredictoVerificacionValido(okV2, { esperaIdsig: true }), false);
  assert.equal(veredictoVerificacionValido(okV2V4, { esperaIdsig: true }), true);
  assert.equal(veredictoVerificacionValido({ tipo: "terminado", codigo: 0, consola: "v1 ok" }), false);
  const conPrefijo = { tipo: "terminado", codigo: 0,
    consola: "\u001b[32m[verify] " + v2 + "\u001b[0m\n[verify] " + v4 };
  assert.equal(veredictoVerificacionValido(conPrefijo, { esperaIdsig: true }), true);
  const cnMalicioso = { tipo: "terminado", codigo: 0,
    consola: v2 + "\ncertificado v2: ok, CN=malo · v4 (APK Signature Scheme v4): ok" };
  assert.equal(veredictoVerificacionValido(cnMalicioso, { esperaIdsig: true }), false,
    "un CN del certificado no puede fabricar el veredicto v4");
  assert.equal(veredictoVerificacionValido({ tipo: "terminado", codigo: 0,
    consola: "v2 (APK Signature Scheme v2): ok\n" +
      "certificado v4 (APK Signature Scheme v4): ok, CN=malo" }, { esperaIdsig: true }), false);
  assert.equal(veredictoVerificacionValido({ tipo: "terminado", codigo: 0,
    consola: v2 + "\ncertificado Android Debug, CN=malo\nv4 (APK Signature Scheme v4): ok " },
  { esperaIdsig: true }), false, "un CN con salto de línea tras certificado no fabrica v4");
  const orden = [];
  const artefactoFalso = Object.freeze({ ok: true });
  const e1 = enVerificando();
  const res1 = await prepararPublicacionBuild(e1, {
    esperaIdsig: true,
    verificar: async () => { orden.push("verificar"); assert.equal(e1.estado().fase, "verificando"); return okV2V4; },
    sellar: async () => { orden.push("sellar"); assert.equal(e1.estado().fase, "publicando"); return artefactoFalso; },
    descargar: async () => { orden.push("descargar"); },
    ofrecerDescarga: async () => { orden.push("idsig"); },
  });
  assert.deepEqual(orden, ["verificar", "sellar", "descargar", "idsig"]);
  assert.equal(res1.ok, true);
  assert.equal(res1.artefacto, artefactoFalso);
  assert.equal(e1.estado().fase, "publicando");

  const eSinV4 = enVerificando();
  const llamadasSinV4 = [];
  const resSinV4 = await prepararPublicacionBuild(eSinV4, {
    esperaIdsig: true,
    verificar: async () => okV2,
    sellar: async () => { llamadasSinV4.push("sellar"); return artefactoFalso; },
    descargar: async () => { llamadasSinV4.push("descargar"); },
    ofrecerDescarga: async () => { llamadasSinV4.push("idsig"); },
  });
  assert.equal(resSinV4.ok, false);
  assert.match(resSinV4.motivo, /v4/);
  assert.deepEqual(llamadasSinV4, []);
  assert.equal(eSinV4.estado().fase, "fallido");

  const eSinV2 = enVerificando();
  assert.equal((await prepararPublicacionBuild(eSinV2, {
    esperaIdsig: false,
    verificar: async () => ({ tipo: "terminado", codigo: 0, consola: v4 }),
    sellar: async () => { throw new Error("no"); },
    descargar: async () => {},
    ofrecerDescarga: async () => {},
  })).motivo.includes("v2"), true);
  assert.equal(eSinV2.estado().fase, "fallido");

  for (const verificacion of [
    { tipo: "terminado", codigo: 3, consola: v2 }, { tipo: "error", codigo: 0, consola: v2 }, {}, null,
  ]) {
    const e = enVerificando();
    const llamadas = [];
    const res = await prepararPublicacionBuild(e, {
      verificar: async () => verificacion,
      sellar: async () => { llamadas.push("sellar"); return artefactoFalso; },
      descargar: async () => { llamadas.push("descargar"); },
      ofrecerDescarga: async () => { llamadas.push("idsig"); },
    });
    assert.equal(res.ok, false);
    assert.equal(res.motivo, "la verificación no terminó con código 0");
    assert.deepEqual(llamadas, [], "una verificación no válida no sella ni cambia enlaces");
    assert.equal(e.estado().fase, "fallido");
    assert.equal(e.estado().codigo, verificacion && verificacion.tipo === "terminado" ? verificacion.codigo : 1);
  }
  for (const fallo of ["descargar", "idsig", "verificar", "sellar"]) {
    const e = enVerificando();
    const error = new Error("fallo en " + fallo);
    let relanzado = null;
    try {
      await prepararPublicacionBuild(e, {
        verificar: async () => {
          if (fallo === "verificar") throw error;
          return okV2;
        },
        sellar: async () => { if (fallo === "sellar") throw error; return artefactoFalso; },
        descargar: async () => { if (fallo === "descargar") throw error; },
        ofrecerDescarga: async () => { if (fallo === "idsig") throw error; },
      });
    } catch (err) { relanzado = err; }
    assert.equal(relanzado, error);
    assert.equal(e.estado().fase, "fallido");
    assert.equal(e.estado().codigo, 1);
    assert.equal(e.estado().error, "fallo en " + fallo);
  }
});

test("cancelación antes/durante verificación o hash no publica enlaces ni sella", async () => {
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  const crear = () => {
    const e = crearEjecucionBuild(s);
    e.avanzar("guardando");
    e.avanzar("compilando");
    return e;
  };
  const e1 = crear();
  e1.cancelar("antes");
  let llamadas = 0;
  const okV2 = { tipo: "terminado", codigo: 0,
    consola: "v2 (APK Signature Scheme v2): ok — 7 entradas" };
  const res1 = await prepararPublicacionBuild(e1, {
    verificar: async () => { llamadas += 1; return okV2; },
    sellar: async () => { llamadas += 1; return {}; },
    descargar: async () => { llamadas += 1; },
    ofrecerDescarga: async () => { llamadas += 1; },
  });
  assert.equal(res1.ok, false);
  assert.equal(res1.motivo, "cancelado");
  assert.equal(llamadas, 0);

  const e2 = crear();
  const res2 = await prepararPublicacionBuild(e2, {
    verificar: async () => { e2.cancelar("durante verify"); return okV2; },
    sellar: async () => { llamadas += 1; return {}; },
    descargar: async () => { llamadas += 1; },
    ofrecerDescarga: async () => { llamadas += 1; },
  });
  assert.equal(res2.ok, false);
  assert.equal(res2.motivo, "cancelado");
  assert.equal(e2.estado().fase, "cancelado");
  assert.equal(llamadas, 0);

  const e3 = crear();
  const res3 = await prepararPublicacionBuild(e3, {
    verificar: async () => okV2,
    sellar: async () => { e3.cancelar("tras esperar hash"); return null; },
    descargar: async () => { llamadas += 1; },
    ofrecerDescarga: async () => { llamadas += 1; },
  });
  assert.equal(res3.ok, false);
  assert.equal(res3.motivo, "cancelado");
  assert.equal(llamadas, 0);
});

test("dos builds con barrera conservan bytes, digest y última APK de su instantánea", async () => {
  const s1 = crearSolicitudBuild(base({ tipo: "debug", revisionProyecto: "r1" }));
  const s2 = crearSolicitudBuild(base({ tipo: "debug", revisionProyecto: "r2" }));
  let ruta = new TextEncoder().encode("apk-A");
  let idsig = new TextEncoder().encode("sig-A");
  const cap1 = await capturarArtefactoBuild({
    ruta: "/proyecto/build/app.apk",
    leerBytes: async () => ruta,
    leerIdsig: async () => idsig,
  });
  assert.equal(new TextDecoder().decode(cap1.bytes), "apk-A");
  assert.equal(new TextDecoder().decode(cap1.idsig), "sig-A");
  // El segundo build sobrescribe la ruta y no lleva idsig (v4 apagado).
  ruta = new TextEncoder().encode("apk-B");
  idsig = null;
  const cap2 = await capturarArtefactoBuild({
    ruta: "/proyecto/build/app.apk",
    leerBytes: async () => ruta,
    leerIdsig: async () => idsig,
  });
  assert.equal(new TextDecoder().decode(cap2.bytes), "apk-B");
  assert.equal(cap2.idsig, null);
  assert.equal(new TextDecoder().decode(cap1.bytes), "apk-A", "la instantánea no cambia al pisar la ruta");

  const ejecutarPublicacion = async (s, cap) => {
    const e = crearEjecucionBuild(s);
    e.avanzar("guardando");
    e.avanzar("compilando");
    let descargado = null, idsigOfrecido = undefined;
    const res = await prepararPublicacionBuild(e, {
      esperaIdsig: !!(cap.idsig && cap.idsig.length),
      verificar: async () => ({ tipo: "terminado", codigo: 0, consola: [
        "v2 (APK Signature Scheme v2): ok — 7 entradas",
        cap.idsig ? "v4 (APK Signature Scheme v4): ok — árbol de verity" : "",
      ].filter(Boolean).join("\n") }),
      sellar: () => sellarArtefactoBuild(e, s, { ruta: cap.ruta, leerBytes: () => cap.bytes }),
      descargar: async () => { descargado = cap.bytes; },
      ofrecerDescarga: async () => { idsigOfrecido = cap.idsig; },
    });
    return { res, descargado, idsigOfrecido };
  };
  const a = await ejecutarPublicacion(s1, cap1);
  const b = await ejecutarPublicacion(s2, cap2);
  assert.equal(a.res.ok, true);
  assert.equal(b.res.ok, true);
  assert.equal(new TextDecoder().decode(a.descargado), "apk-A");
  assert.equal(new TextDecoder().decode(b.descargado), "apk-B");
  assert.equal(new TextDecoder().decode(a.idsigOfrecido), "sig-A");
  assert.equal(b.idsigOfrecido, null);
  assert.equal(a.res.artefacto.sha256,
    createHash("sha256").update(new TextEncoder().encode("apk-A")).digest("hex"));
  assert.equal(b.res.artefacto.sha256,
    createHash("sha256").update(new TextEncoder().encode("apk-B")).digest("hex"));
  assert.notEqual(a.res.artefacto.sha256, b.res.artefacto.sha256);

  let escrito = null, metaEscrita = null;
  const hospedador = {
    bytes: async () => new TextEncoder().encode("otro-contenido-en-la-ruta"),
    escribir: async (destino, bytes) => {
      if (destino === "/sdk/ultimo.apk") escrito = bytes;
      else metaEscrita = JSON.parse(new TextDecoder().decode(bytes));
      return { tipo: "ok" };
    },
  };
  const meta = await guardarUltimaApk(hospedador, "/proyecto/build/app.apk",
    { tipo: "debug", paquete: "com.ejemplo.app", bytes: cap1.bytes });
  assert.equal(new TextDecoder().decode(escrito), "apk-A");
  assert.equal(meta.sha256, a.res.artefacto.sha256);
  assert.equal(metaEscrita.sha256, a.res.artefacto.sha256);
  assert.equal(resultadoTerminadoOk({ tipo: "terminado", codigo: 0 }), true);
  assert.equal(resultadoTerminadoOk({ tipo: "terminado", codigo: 2 }), false);
});

test("verificar par temporal escribe apk e idsig, verifica y limpia ambos siempre", async () => {
  const bytes = new TextEncoder().encode("APK");
  const idsig = new TextEncoder().encode("IDSIG");
  const eventos = [];
  const vistos = [];
  const ok = { tipo: "terminado", codigo: 0, consola: "[verify] v2 (APK Signature Scheme v2): ok" };
  const res = await ejecutarVerificacionTemporal(
    { bytes, idsig },
    {
      token: "tok-1",
      escribir: async (ruta, datos) => { eventos.push(["escribir", ruta, new TextDecoder().decode(datos)]); return { tipo: "ok" }; },
      limpiar: async (ruta) => { eventos.push(["limpiar", ruta]); },
      ejecutar: async (ruta) => { vistos.push(ruta); return ok; },
    },
  );
  assert.equal(res.resultado, ok);
  assert.equal(res.temporal, true);
  assert.equal(res.ruta, "/sdk/.apkc-verificar-tok-1.apk");
  assert.equal(res.rutaIdsig, "/sdk/.apkc-verificar-tok-1.apk.idsig");
  assert.deepEqual(vistos, ["/sdk/.apkc-verificar-tok-1.apk"]);
  assert.deepEqual(eventos, [
    ["escribir", "/sdk/.apkc-verificar-tok-1.apk", "APK"],
    ["escribir", "/sdk/.apkc-verificar-tok-1.apk.idsig", "IDSIG"],
    ["limpiar", "/sdk/.apkc-verificar-tok-1.apk.idsig"],
    ["limpiar", "/sdk/.apkc-verificar-tok-1.apk"],
  ]);

  // Sin idsig (v4 apagado): solo se escribe y limpia la APK.
  eventos.length = 0;
  await ejecutarVerificacionTemporal({ bytes, idsig: null }, {
    token: "tok-2",
    escribir: async (ruta) => { eventos.push(["escribir", ruta]); return { tipo: "ok" }; },
    limpiar: async (ruta) => { eventos.push(["limpiar", ruta]); },
    ejecutar: async () => ok,
  });
  assert.deepEqual(eventos, [
    ["escribir", "/sdk/.apkc-verificar-tok-2.apk"],
    ["limpiar", "/sdk/.apkc-verificar-tok-2.apk"],
  ]);

  // Error del verificador: se limpian las dos copias y se relanza el fallo.
  eventos.length = 0;
  const errorVerificar = new Error("verify caído");
  await assert.rejects(ejecutarVerificacionTemporal({ bytes, idsig }, {
    token: "tok-3",
    escribir: async () => ({ tipo: "ok" }),
    limpiar: async (ruta) => { eventos.push(["limpiar", ruta]); },
    ejecutar: async () => { throw errorVerificar; },
  }), errorVerificar);
  assert.deepEqual(eventos, [
    ["limpiar", "/sdk/.apkc-verificar-tok-3.apk.idsig"],
    ["limpiar", "/sdk/.apkc-verificar-tok-3.apk"],
  ]);

  // Error al escribir el .idsig: se relanza y se limpia la apk ya escrita.
  eventos.length = 0;
  await assert.rejects(ejecutarVerificacionTemporal({ bytes, idsig }, {
    token: "tok-3b",
    escribir: async (ruta) => {
      eventos.push(["escribir", ruta]);
      return ruta.endsWith(".idsig") ? { tipo: "error", error: "sin cuota" } : { tipo: "ok" };
    },
    limpiar: async (ruta) => { eventos.push(["limpiar", ruta]); },
    ejecutar: async () => { eventos.push(["ejecutar"]); return ok; },
  }), /sin cuota/);
  assert.equal(eventos.some((e) => e[0] === "ejecutar"), false, "no verifica si el par no se pudo escribir");
  assert.deepEqual(eventos, [
    ["escribir", "/sdk/.apkc-verificar-tok-3b.apk"],
    ["escribir", "/sdk/.apkc-verificar-tok-3b.apk.idsig"],
    ["limpiar", "/sdk/.apkc-verificar-tok-3b.apk.idsig"],
    ["limpiar", "/sdk/.apkc-verificar-tok-3b.apk"],
  ]);

  // Par inválido: la verificación devuelve código no cero y no habilita publicar.
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  const e = crearEjecucionBuild(s);
  e.avanzar("guardando"); e.avanzar("compilando");
  let llamadas = 0;
  const publicacion = await prepararPublicacionBuild(e, {
    esperaIdsig: true,
    verificar: async () => {
      const par = await ejecutarVerificacionTemporal({ bytes, idsig }, {
        token: "tok-4",
        escribir: async () => ({ tipo: "ok" }),
        limpiar: async () => {},
        ejecutar: async () => ({ tipo: "terminado", codigo: 1,
          consola: "v2 (APK Signature Scheme v2): ok\nv4 (APK Signature Scheme v4): mal — árbol alterado" }),
      });
      return par.resultado;
    },
    sellar: async () => { llamadas += 1; return {}; },
    descargar: async () => { llamadas += 1; },
    ofrecerDescarga: async () => { llamadas += 1; },
  });
  assert.equal(publicacion.ok, false);
  assert.equal(llamadas, 0, "un par inválido no publica");
  assert.equal(e.estado().fase, "fallido");
});

test("preview/swap solo procesa la huella verificada bajo candado o se omite", async () => {
  const sha = (texto) => createHash("sha256").update(texto).digest("hex");
  const shaA = sha("apk-A"), shaB = sha("apk-B");
  let ruta = new TextEncoder().encode("apk-B");
  let dentro = false, acciones = 0;
  const conBloqueo = async (fn) => {
    assert.equal(dentro, false, "el candado no se anida");
    dentro = true;
    try { return await fn(); } finally { dentro = false; }
  };
  const omitidos = [];
  const resA = await ejecutarAccionSobreArtefacto({
    shaEsperado: shaA, conBloqueo,
    leerActual: async () => ruta,
    huella: async (b) => sha(new TextDecoder().decode(b)),
    accion: async () => { acciones += 1; return "A"; },
    alOmitir: (causa) => omitidos.push(causa),
  });
  assert.equal(resA, null, "si la ruta ya tiene B, la acción de A se omite");
  assert.equal(acciones, 0);
  assert.deepEqual(omitidos, ["cambiado"]);
  const resB = await ejecutarAccionSobreArtefacto({
    shaEsperado: shaB, conBloqueo,
    leerActual: async () => ruta,
    huella: async (b) => sha(new TextDecoder().decode(b)),
    accion: async () => { acciones += 1; return "B"; },
    alOmitir: (causa) => omitidos.push(causa),
  });
  assert.equal(resB, "B");
  assert.equal(acciones, 1);
  ruta = null;
  const resAusente = await ejecutarAccionSobreArtefacto({
    shaEsperado: shaA, conBloqueo,
    leerActual: async () => ruta,
    huella: async (b) => sha(new TextDecoder().decode(b)),
    accion: async () => { acciones += 1; return "no"; },
    alOmitir: (causa) => omitidos.push(causa),
  });
  assert.equal(resAusente, null);
  assert.equal(acciones, 1);
  assert.deepEqual(omitidos, ["cambiado", "ausente"]);
});

test("Detener durante verify cancela el build dueño y no al que espera en cola", async () => {
  const descriptorDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const descriptorNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const elems = new Map([
    ["v4-compilar", { checked: true }],
    ["inc-compilar", { checked: true }],
    ["hotswap-compilar", { checked: false }],
    ["ultimo-codigo", { textContent: "" }],
    ["estado-pestana", { textContent: "" }],
    ["estado-verificacion", { textContent: "" }],
    ["descargar-apk-compilada", { hidden: true }],
    ["descargar-idsig-compilada", { hidden: true }],
  ]);
  const fakeDoc = {
    getElementById: (id) => elems.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {} },
      setAttribute() {}, appendChild() {}, append() {}, addEventListener() {} }),
    body: { dataset: { vista: "pestana" } },
    documentElement: { dataset: {} },
    addEventListener() {}, removeEventListener() {},
  };
  let cola = Promise.resolve();
  const fakeNav = { locks: { request(_nombre, _opciones, tarea) {
    const turno = cola.then(() => tarea());
    cola = turno.catch(() => {});
    return turno;
  } } };
  Object.defineProperty(globalThis, "document", { value: fakeDoc, configurable: true, writable: true });
  Object.defineProperty(globalThis, "navigator", { value: fakeNav, configurable: true, writable: true });

  const h = pestana.hospedador;
  const metodos = ["cwd", "ejecutar", "bytes", "escribir", "limpiar", "escucharSalida", "cancelar", "leer", "arbol"];
  const originales = Object.fromEntries(metodos.map((m) => [m, h[m]]));
  const eventos = [];
  const verifies = [];
  let verifyA = null, verifyB = null;
  let lecturasDescarga = 0, escriturasUltima = 0;
  h.cwd = async () => {};
  h.escucharSalida = () => {};
  h.arbol = async () => ({ nodos: [] });
  h.ejecutar = (argv) => {
    eventos.push(argv[0]);
    if (argv[0] === "build") return Promise.resolve({ tipo: "terminado", codigo: 0, consola: "" });
    if (argv[0] === "verify") {
      return new Promise((resolve) => {
        const v = { resolve, ruta: argv[1] };
        verifies.push(v);
        if (verifies.length === 1) verifyA = v; else verifyB = v;
      });
    }
    return Promise.resolve({ tipo: "terminado", codigo: 0, consola: "" });
  };
  h.cancelar = () => {
    if (verifyA) {
      const v = verifyA;
      verifyA = null;
      v.resolve({ tipo: "error", error: "comando detenido por el usuario", consola: "" });
    }
    return true;
  };
  h.bytes = async (ruta) => ruta.endsWith(".idsig")
    ? new TextEncoder().encode("sig") : new TextEncoder().encode("apk");
  h.escribir = async (ruta) => {
    if (ruta === "/sdk/ultimo.apk" || ruta === "/sdk/ultimo.json") escriturasUltima += 1;
    return { tipo: "ok" };
  };
  h.limpiar = async () => {};
  h.leer = async () => { lecturasDescarga += 1; return { bytes: new Uint8Array(0) }; };
  const esperar = async (cond, ms = 1000) => {
    const limite = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > limite) throw new Error("tiempo de espera agotado");
      await new Promise((ok) => setTimeout(ok, 5));
    }
  };
  try {
    const k = { ruta: "/sdk/debug.keystore", pass: "android", alias: "androiddebugkey" };
    const sdk = { api: 34, codename: "14", ruta: "/sdk/android.jar" };
    const promesaA = pestana.compilarCon(k, "debug", { revisionProyecto: "A" }, sdk);
    await esperar(() => !!verifyA);
    assert.equal(eventos.filter((e) => e === "build").length, 1);
    const promesaB = pestana.compilarCon(k, "debug", { revisionProyecto: "B" }, sdk);
    await new Promise((ok) => setTimeout(ok, 20));
    assert.equal(eventos.filter((e) => e === "build").length, 1,
      "el segundo build espera en el candado del primero");
    pestana.detener();
    await promesaA;
    await esperar(() => !!verifyB);
    assert.equal(eventos.filter((e) => e === "build").length, 2);
    assert.match(verifyB.ruta, /\.apkc-verificar-.*\.apk$/);
    verifyB.resolve({ tipo: "error", error: "fin de prueba", consola: "" });
    await promesaB;
    assert.equal(lecturasDescarga, 0, "ningún build cancelado o fallido publica descargas");
    assert.equal(escriturasUltima, 0, "ninguno guarda última APK");
    assert.equal(elems.get("descargar-apk-compilada").hidden, true);
    assert.equal(elems.get("descargar-idsig-compilada").hidden, true);
  } finally {
    for (const [m, fn] of Object.entries(originales)) h[m] = fn;
    if (descriptorDoc) Object.defineProperty(globalThis, "document", descriptorDoc);
    else delete globalThis.document;
    if (descriptorNav) Object.defineProperty(globalThis, "navigator", descriptorNav);
    else delete globalThis.navigator;
  }
});

test("release limpia la contraseña si falla el guardado o la solicitud, sin compilar", async () => {
  const descriptorDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const descriptorNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const password = { value: "clave-release-secreta" };
  const elems = new Map([
    ["v4-compilar", { checked: true }],
    ["inc-compilar", { checked: true }],
    ["storepass-compilar", password],
    ["ultimo-codigo", { textContent: "" }],
    ["estado-pestana", { textContent: "" }],
  ]);
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: {
    getElementById: (id) => elems.get(id) || null,
    querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, dataset: {} }),
    body: { dataset: { vista: "pestana" } }, addEventListener() {}, removeEventListener() {},
  } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true,
    value: { locks: { request: (_n, _o, tarea) => tarea() } } });
  const h = pestana.hospedador;
  const metodos = ["cwd", "ejecutar", "bytes", "escribir", "limpiar", "escucharSalida", "cancelar", "leer", "arbol"];
  const originales = Object.fromEntries(metodos.map((m) => [m, h[m]]));
  let compilaciones = 0;
  h.ejecutar = async () => { compilaciones += 1; return { tipo: "terminado", codigo: 0, consola: "" }; };
  h.cwd = async () => {};
  h.bytes = async () => new Uint8Array([1]);
  h.escribir = async () => ({ tipo: "ok" });
  h.limpiar = async () => {};
  h.escucharSalida = () => {};
  h.leer = async () => ({ bytes: new Uint8Array(0) });
  h.arbol = async () => ({ nodos: [] });
  const docsAntes = pestana.DOCUMENTOS.lista;
  const activaAntes = pestana.DOCUMENTOS.activa;
  try {
    const k = { ruta: "/sdk/release.keystore", pass: "secreto", alias: "release" };
    const sdk = { api: 34, codename: "14", ruta: "/sdk/android.jar" };
    // 1) guardarParaCompilar devuelve -1 (documento inactivo sucio sin texto)
    pestana.DOCUMENTOS.lista = [{ ruta: "/proyecto/a.txt", sucio: true, soloLectura: false, texto: null }];
    pestana.DOCUMENTOS.activa = null;
    assert.equal(await pestana.compilarCon(k, "release", {}, sdk), null);
    assert.equal(password.value, "", "el fallo de guardado limpia la contraseña release");
    assert.equal(compilaciones, 0, "no se invoca el compilador si el guardado falla");

    // 2) crearSolicitudBuild lanza (SDK inválido) antes de abrir el candado
    pestana.DOCUMENTOS.lista = [];
    password.value = "otra-clave-release";
    await assert.rejects(pestana.compilarCon(k, "release", {}, { api: "x", codename: "14", ruta: "/sdk/a.jar" }),
      /número de API/);
    assert.equal(password.value, "", "el error al preparar la solicitud limpia la contraseña release");
    assert.equal(compilaciones, 0, "no se invoca el compilador si falla la solicitud");
  } finally {
    pestana.DOCUMENTOS.lista = docsAntes;
    pestana.DOCUMENTOS.activa = activaAntes;
    for (const [m, fn] of Object.entries(originales)) h[m] = fn;
    if (descriptorDoc) Object.defineProperty(globalThis, "document", descriptorDoc); else delete globalThis.document;
    if (descriptorNav) Object.defineProperty(globalThis, "navigator", descriptorNav); else delete globalThis.navigator;
  }
});

test("pestana conecta revisiones y el contrato queda encadenado a npm test y CI", () => {
  const pestana = readFileSync(new URL("./pestana.js", import.meta.url), "utf8");
  assert.match(pestana, /revisionProyecto: opciones\.revisionProyecto \|\| revisionDeProyecto\(\)/);
  assert.match(pestana, /revisionActual\(doc\.ruta\)/);
  const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
  assert.match(pkg.scripts.test, /node --test prueba-servicio-build\.mjs/);
  const workflow = readFileSync(new URL("./.github/workflows/test.yml", import.meta.url), "utf8");
  assert.match(workflow, /node --test prueba-servicio-build\.mjs/);
});

test("pestana conecta fases, salida, cancelación y artefacto del build real", () => {
  const pestana = readFileSync(new URL("./pestana.js", import.meta.url), "utf8");
  assert.match(pestana, /ejecucion = crearEjecucionBuild\(solicitud\)/);
  assert.match(pestana, /EJECUCION_BUILD_ACTIVA = ejecucion/);
  assert.match(pestana, /EJECUCION_BUILD_ACTIVA\.cancelar\("detenido"\)/);
  assert.match(pestana, /if \(EJECUCION_BUILD_ACTIVA && opciones\.build\) EJECUCION_BUILD_ACTIVA\.registrarSalida\(texto\)/);
  assert.match(pestana, /await prepararPublicacionBuild\(ejecucion, \{/);
  assert.match(pestana, /esperaIdsig: Boolean\(solicitud\.v4\)/);
  assert.match(pestana, /verificar: \(\) => verificarLoCompilado\(capturaBuild\)/);
  assert.match(pestana, /sellar: \(\) => sellarArtefactoBuild\(ejecucion, solicitud, \{/);
  assert.match(pestana, /capturaBuild = await capturarArtefactoBuild\(\{/);
  assert.match(pestana, /leerIdsig: v4 \?/);
  assert.match(pestana, /guardarUltimaApk\(hospedador, PROYECTO \+ "\/build\/app\.apk",\s*\{ tipo, bytes: capturaBuild\.bytes \}\)/);
  assert.match(pestana, /async function verificarLoCompilado\(instantanea = null\)/);
  assert.match(pestana, /ejecutarVerificacionTemporal\(instantanea, \{/);
  assert.match(pestana, /escribir: \(ruta, bytes\) => hospedador\.escribir\(ruta, bytes\)/);
  assert.match(pestana, /limpiar: \(ruta\) => hospedador\.limpiar\(ruta\)/);
  assert.match(pestana, /conArtefactoVerificado\(shaArtefacto, accionTrasPublicar/);
  assert.match(pestana, /ejecutarAccionSobreArtefacto\(\{/);
  // La ejecución activa se fija dentro del candado que también cubre verify/publicación,
  // y se suelta en el finally del mismo flujo: Detener cancela el dueño real.
  assert.match(pestana, /EJECUCION_BUILD_ACTIVA = ejecucion;/);
  assert.match(pestana, /if \(ejecucion && EJECUCION_BUILD_ACTIVA === ejecucion\) EJECUCION_BUILD_ACTIVA = null;/);
  assert.ok(pestana.indexOf("r = await conBloqueo(async () => {") <
    pestana.indexOf("verificarLoCompilado(capturaBuild)"));
  // La cadena exacta que vigila prueba.js no puede desaparecer al conectar el flujo.
  assert.ok(pestana.includes("const r = await correr(argv, { build: tipo });"));
});
