import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import {
  TIPOS_BUILD, FASES_BUILD, crearSolicitudBuild, identidadSolicitud,
  argvDeSolicitud, redactarArgv, crearEjecucionBuild, crearArtefactoBuild, coincideArtefacto,
} from "./servicio-build.mjs";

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

test("redactarArgv conserva la semántica actual y no muta el argv real", () => {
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

test("las fases avanzan sin retroceder y la cancelación detiene el flujo", () => {
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  const e = crearEjecucionBuild(s, { limiteSalida: 20 });
  assert.equal(e.estado().fase, "preparando");
  assert.equal(e.puedeContinuar(), true);
  e.avanzar("guardando");
  e.avanzar("compilando");
  e.avanzar("compilando");
  assert.throws(() => e.avanzar("guardando"), /retroceder/);
  assert.throws(() => e.avanzar("inventada"), /desconocida/);
  assert.equal(e.registrarSalida("12345678901234567890").salida.length, 20);
  assert.equal(e.registrarSalida("XYZ").salida, "45678901234567890XYZ");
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

test("terminar distingue fallo, éxito y artefacto de otra solicitud", async () => {
  const s = crearSolicitudBuild(base({ tipo: "debug" }));
  const e = crearEjecucionBuild(s);
  e.avanzar("compilando");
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

  const rechazada = crearEjecucionBuild(s);
  assert.throws(() => rechazada.terminar({ codigo: 0 }), /no pertenece/);
  assert.equal(rechazada.estado().terminal, false);
  assert.equal(rechazada.estado().fase, "preparando");
  const ok = crearEjecucionBuild(s);
  ok.avanzar("compilando");
  ok.avanzar("verificando");
  ok.avanzar("publicando");
  const fin = ok.terminar({ codigo: 0, artefacto });
  assert.equal(fin.fase, "completado");
  assert.equal(fin.artefacto.sha256, esperado);
  assert.throws(() => crearEjecucionBuild(s).terminar({ codigo: 0, artefacto: { ...artefacto, solicitud: otra.id } }),
    /no pertenece/);
  assert.throws(() => crearEjecucionBuild(s).terminar({ codigo: 0,
    artefacto: { ...artefacto, ruta: "/proyecto/../app.apk" } }), /no pertenece/);
});
