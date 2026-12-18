import test from "node:test";
import assert from "node:assert/strict";
import { crearSolicitudBuild, argvDeSolicitud, identidadSolicitud } from "./servicio-build.mjs";
import {
  CATALOGO_SDK, crearSeleccionSdk, capturarSdkParaBuild, crearCatalogoSdk,
} from "./catalogo-sdk.mjs";

const base = (sdkExtra = {}) => ({
  proyecto: "/proyecto",
  tipo: "debug",
  sdk: { api: 34, codename: "14", ruta: "/sdk/android.jar", ...sdkExtra },
  keystore: { ruta: "/sdk/debug.keystore", alias: "androiddebugkey" },
});
const sel = (extra = {}) => capturarSdkParaBuild(crearSeleccionSdk({
  proyectoId: "/proyecto", descriptorId: "google-34", compileSdk: 34,
  minSdk: 21, targetSdk: 34, runtimeSdk: null, ...extra,
}));

test("sin seleccionSdk la solicitud conserva exactamente el argv y la forma anteriores", () => {
  const s = crearSolicitudBuild(base());
  assert.equal(Object.hasOwn(s.sdk, "seleccionSdk"), false);
  assert.deepEqual(argvDeSolicitud(s, { storepass: "android" }), [
    "build", "--inc", "--linker", "go", "--compiler", "go",
    "--android-jar", "/sdk/android.jar", "--sdk-version", "34", "--codename", "14",
    "--keystore", "/sdk/debug.keystore", "--storepass", "android",
    "--keyalias", "androiddebugkey", "--v4=true",
  ]);
});

test("acepta seleccionSdk válida, la congela dentro de sdk y no cambia el argv", () => {
  const capturada = sel({ runtimeSdk: 33 });
  const s = crearSolicitudBuild(base({ seleccionSdk: capturada }));
  assert.equal(Object.isFrozen(s.sdk), true);
  assert.equal(Object.isFrozen(s.sdk.seleccionSdk), true);
  assert.equal(s.sdk.seleccionSdk.descriptorId, "google-34");
  assert.equal(s.sdk.seleccionSdk.compileSdk, 34);
  assert.equal(s.sdk.seleccionSdk.minSdk, 21);
  assert.equal(s.sdk.seleccionSdk.targetSdk, 34);
  assert.equal(s.sdk.seleccionSdk.runtimeSdk, 33);
  assert.equal(s.sdk.seleccionSdk.rutaCanonica,
    "/sdk/catalogo/google/api-34/" + CATALOGO_SDK.porId("google-34").sha256 + ".jar");
  assert.deepEqual(argvDeSolicitud(s, { storepass: "android" }),
    argvDeSolicitud(crearSolicitudBuild(base()), { storepass: "android" }));
  assert.equal(identidadSolicitud(s), s.id);

  // Una selección de crearSeleccionSdk sin rutaCanonica también se normaliza al capturarla.
  const plana = crearSeleccionSdk({
    proyectoId: "/proyecto", descriptorId: "google-34", compileSdk: 34,
    minSdk: 21, targetSdk: 34,
  });
  const canonica = CATALOGO_SDK.rutaCanonica(CATALOGO_SDK.porId("google-34"));
  const sCanonica = crearSolicitudBuild(base({ ruta: canonica, seleccionSdk: plana }));
  assert.equal(sCanonica.sdk.seleccionSdk.rutaCanonica, canonica);
  assert.equal(sCanonica.sdk.ruta, canonica);
  assert.equal(argvDeSolicitud(sCanonica, { storepass: "android" })[7], canonica);
  // La instantánea sobrevive a una ida y vuelta JSON y conserva su identidad.
  const copia = JSON.parse(JSON.stringify(sCanonica));
  assert.equal(identidadSolicitud(copia), sCanonica.id);
});

test("la identidad de la solicitud incluye la selección SDK capturada", () => {
  const baseS = crearSolicitudBuild(base({ seleccionSdk: sel() }));
  const cambios = [
    sel({ minSdk: 23 }),
    sel({ targetSdk: 33 }),
    sel({ runtimeSdk: 30 }),
    sel({ descriptorId: "apkc-34" }),
  ];
  for (const seleccion of cambios) {
    const otra = crearSolicitudBuild(base({ seleccionSdk: seleccion }));
    assert.notEqual(otra.id, baseS.id, JSON.stringify(seleccion));
  }
});

test("rechaza selecciones de otro proyecto, API, ruta o huella manipulada", () => {
  assert.throws(() => crearSolicitudBuild(base({
    seleccionSdk: sel({ proyectoId: "/otro" }),
  })), /no pertenece a este proyecto/);
  assert.throws(() => crearSolicitudBuild(base({
    seleccionSdk: sel({ descriptorId: "google-33", compileSdk: 33 }),
  })), /compileSdk/);
  assert.throws(() => crearSolicitudBuild(base({
    ruta: "/sdk/otro.jar", seleccionSdk: sel(),
  })), /ruta no corresponde/);
  assert.throws(() => crearSolicitudBuild({
    ...base(),
    sdk: { api: 33, codename: "13", ruta: "/sdk/android.jar", seleccionSdk: sel({
      descriptorId: "google-33", compileSdk: 33,
    }) },
  }), /ruta no corresponde/);
  const g34 = sel();
  for (const manip of [
    { ...g34, sha256: "0".repeat(64) },
    { ...g34, bytes: g34.bytes + 1 },
    { ...g34, proveedor: "apkc" },
    { ...g34, revision: "otra" },
    { ...g34, compileSdk: 33 },
  ]) {
    assert.throws(() => crearSolicitudBuild(base({ seleccionSdk: manip })), /seleccionSdk/);
  }
  assert.throws(() => crearSolicitudBuild(base({ seleccionSdk: null })), /seleccionSdk/);
  assert.throws(() => crearSolicitudBuild(base({ seleccionSdk: "no" })), /seleccionSdk/);
  const raro = crearCatalogoSdk({
    descriptores: [{
      ...CATALOGO_SDK.porId("google-34"),
      id: "google-34-custom", revision: "custom-rev",
      cobertura: { ...CATALOGO_SDK.porId("google-34").cobertura },
      capacidades: { ...CATALOGO_SDK.porId("google-34").capacidades },
    }],
  });
  const seleccionRara = capturarSdkParaBuild(crearSeleccionSdk({
    proyectoId: "/proyecto", descriptorId: "google-34-custom", compileSdk: 34,
    minSdk: 21, targetSdk: 34, catalogo: raro,
  }), { catalogo: raro });
  assert.throws(() => crearSolicitudBuild(base({ seleccionSdk: seleccionRara })), /seleccionSdk/);
});
