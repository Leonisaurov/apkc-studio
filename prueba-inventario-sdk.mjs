import test from "node:test";
import assert from "node:assert/strict";
import {
  CATALOGO_SDK, crearCatalogoSdk, inventariarSdk, planificarPreparacionSdk,
  crearSeleccionSdk, capturarSdkParaBuild, crearRegistroSeleccionesSdk,
} from "./catalogo-sdk.mjs";

const g34 = CATALOGO_SDK.porId("google-34");
const a34 = CATALOGO_SDK.porId("apkc-34");
const g33 = CATALOGO_SDK.porId("google-33");
const g31 = CATALOGO_SDK.porId("google-31");
const archivo = (d, ruta = CATALOGO_SDK.rutaCanonica(d)) => ({ ruta, bytes: d.bytes, sha256: d.sha256 });

test("inventariarSdk clasifica canónicas, legacy, ajenas e inválidas sin mezclar proveedores", () => {
  const canonicaG = CATALOGO_SDK.rutaCanonica(g34);
  const canonicaA = CATALOGO_SDK.rutaCanonica(a34);
  const canonica33 = CATALOGO_SDK.rutaCanonica(g33);
  const inv = inventariarSdk({
    archivos: [
      archivo(g34),
      archivo(a34, "/sdk/android.jar"),
      archivo(g33, "/sdk/android-35.jar"),
      { ruta: canonica33, bytes: g34.bytes, sha256: g34.sha256 },
      { ruta: "/sdk/ajeno.jar", bytes: 10, sha256: "a".repeat(64) },
      { ruta: "/sdk/../sdk/android.jar", bytes: g34.bytes, sha256: g34.sha256 },
      null,
      { ruta: "/sdk/android-27.jar", bytes: -1, sha256: "x" },
      { ruta: "/sdk/catalogo/apkc/api-34/" + g34.sha256 + ".jar", bytes: g33.bytes, sha256: g33.sha256 },
    ],
  });
  assert.equal(inv.canonicas.length, 1);
  assert.equal(inv.canonicas[0].descriptor.id, "google-34");
  assert.equal(inv.canonicas[0].estado, "canonica");
  assert.equal(inv.canonicas[0].rutaCanonica, canonicaG);
  assert.equal(inv.legacy.length, 1);
  assert.equal(inv.legacy[0].descriptor.id, "apkc-34");
  assert.equal(inv.legacy[0].ruta, "/sdk/android.jar");
  assert.equal(inv.legacy[0].rutaCanonica, canonicaA);
  assert.equal(inv.validas.length, 2, "la legacy de API 33 y la canónica cruzada no son válidas");
  assert.equal(inv.invalidas.length, 5);
  assert.match(inv.invalidas[0].motivo, /API/);
  assert.match(inv.invalidas[1].motivo, /ruta canónica/);
  assert.match(inv.invalidas[2].motivo, /ruta fuera/);
  assert.match(inv.invalidas[3].motivo, /entrada inválida/);
  assert.match(inv.invalidas[4].motivo, /tamaño o huella/);
  assert.equal(inv.ajenas.length, 2, "la ruta ajena y la canónica con proveedor cruzado son ajenas");
  assert.equal(inv.ajenas[0].ruta, "/sdk/ajeno.jar");
  assert.equal(inv.ajenas[1].ruta, "/sdk/catalogo/apkc/api-34/" + g34.sha256 + ".jar");
  assert.deepEqual(inv.conflictos, []);
  assert.equal(Object.isFrozen(inv), true);
  assert.equal(Object.isFrozen(inv.entradas), true);
  assert.equal(Object.isFrozen(inv.canonicas), true);
  assert.equal(Object.isFrozen(inv.validas), true);
  assert.equal(Object.isFrozen(inv.entradas[0]), true);
  assert.throws(() => inventariarSdk({ archivos: "no" }), /lista/);
  assert.deepEqual(inventariarSdk().entradas, [], "sin archivos devuelve inventario vacío");
});

test("inventariarSdk detecta conflictos de la misma ruta con contenidos distintos", () => {
  const conflicto = inventariarSdk({
    archivos: [
      archivo(g34, "/sdk/android.jar"),
      archivo(a34, "/sdk/android.jar"),
    ],
  });
  assert.equal(conflicto.conflictos.length, 1);
  assert.equal(conflicto.conflictos[0].ruta, "/sdk/android.jar");
  assert.match(conflicto.conflictos[0].motivo, /contenidos distintos/);
  assert.equal(conflicto.validas.length, 2, "el inventario conserva ambas entradas y marca el conflicto");

  const repetido = inventariarSdk({
    archivos: [archivo(g34, "/sdk/android.jar"), archivo(g34, "/sdk/android.jar")],
  });
  assert.deepEqual(repetido.conflictos, [], "repetir exactamente la misma entrada no es conflicto");
  assert.equal(Object.isFrozen(repetido.conflictos), true);

  // Mismo SHA-256 pero distinto tamaño: la ruta sigue en conflicto.
  const mismoSha = inventariarSdk({
    archivos: [
      { ruta: "/sdk/android.jar", bytes: g34.bytes, sha256: g34.sha256 },
      { ruta: "/sdk/android.jar", bytes: g34.bytes + 1, sha256: g34.sha256 },
    ],
  });
  assert.equal(mismoSha.conflictos.length, 1);
  assert.equal(mismoSha.validas.length, 1, "la primera entrada es legacy válida; la segunda inválida");
});

test("rutas con barra invertida, NUL o segmentos prohibidos nunca son válidas", () => {
  const raras = inventariarSdk({
    archivos: [
      { ruta: "/sdk/\\android.jar", bytes: g34.bytes, sha256: g34.sha256 },
      { ruta: "/sdk/android.jar\0", bytes: g34.bytes, sha256: g34.sha256 },
      { ruta: "/sdk/./android.jar", bytes: g34.bytes, sha256: g34.sha256 },
      { ruta: "/sdk/../sdk/android.jar", bytes: g34.bytes, sha256: g34.sha256 },
      { ruta: "/sdk//android.jar", bytes: g34.bytes, sha256: g34.sha256 },
    ],
  });
  assert.equal(raras.validas.length, 0);
  assert.equal(raras.invalidas.length, 4);
  assert.equal(raras.ajenas.length, 1);
  for (const e of raras.invalidas) assert.match(e.motivo, /ruta fuera/);
});

test("planificarPreparacionSdk decide escribir, migrar o reutilizar sin tocar archivos", () => {
  const canonicaG = CATALOGO_SDK.rutaCanonica(g34);
  assert.deepEqual(planificarPreparacionSdk({ archivos: [], descriptor: g34 }), {
    ok: true, accion: "escribir", descriptor: g34, rutaCanonica: canonicaG,
    rutaOrigen: null, reemplazar: false, motivo: "", conflictos: [],
  });
  assert.equal(planificarPreparacionSdk({
    archivos: [archivo(g34, "/sdk/android.jar")], descriptor: g34,
  }).accion, "migrar");
  const migrar = planificarPreparacionSdk({
    archivos: [archivo(g34, "/sdk/android.jar")], descriptor: g34,
  });
  assert.equal(migrar.rutaOrigen, "/sdk/android.jar");
  assert.equal(migrar.rutaCanonica, canonicaG);
  assert.equal(migrar.reemplazar, false);

  const reutilizar = planificarPreparacionSdk({
    archivos: [archivo(g34)], descriptor: g34,
  });
  assert.equal(reutilizar.accion, "reutilizar");
  assert.equal(reutilizar.rutaOrigen, null);
  assert.equal(planificarPreparacionSdk({
    archivos: [archivo(g34, "/sdk/android.jar"), archivo(g34)], descriptor: g34,
  }).accion, "reutilizar", "la canónica ya presente gana a la copia legacy");

  // Un stub APKC en /sdk/android.jar no se migra como Google: para Google se planifica escribir
  // su propia ruta canónica; para APKC sí se migra su ficha.
  const planGoogle = planificarPreparacionSdk({
    archivos: [archivo(a34, "/sdk/android.jar")], descriptor: g34,
  });
  assert.equal(planGoogle.accion, "escribir");
  assert.equal(planGoogle.rutaCanonica, canonicaG);
  assert.equal(planGoogle.rutaOrigen, null);
  const planApkc = planificarPreparacionSdk({
    archivos: [archivo(a34, "/sdk/android.jar")], descriptor: a34,
  });
  assert.equal(planApkc.accion, "migrar");
  assert.equal(planApkc.rutaCanonica, CATALOGO_SDK.rutaCanonica(a34));

  const reemplazar = planificarPreparacionSdk({
    archivos: [
      { ruta: canonicaG, bytes: g33.bytes, sha256: g33.sha256 },
    ],
    descriptor: g34,
  });
  assert.equal(reemplazar.accion, "escribir");
  assert.equal(reemplazar.reemplazar, true, "una canónica inválida se marca para reemplazo");

  // Migrar sobre una canónica inválida también marca reemplazo; una legacy inválida no.
  const migrarReemplazando = planificarPreparacionSdk({
    archivos: [
      { ruta: canonicaG, bytes: g33.bytes, sha256: g33.sha256 },
      archivo(g34, "/sdk/android.jar"),
    ],
    descriptor: g34,
  });
  assert.equal(migrarReemplazando.accion, "migrar");
  assert.equal(migrarReemplazando.rutaOrigen, "/sdk/android.jar");
  assert.equal(migrarReemplazando.reemplazar, true);
  const legacyInvalida = planificarPreparacionSdk({
    archivos: [
      { ruta: "/sdk/android.jar", bytes: g34.bytes, sha256: "0".repeat(64) },
    ],
    descriptor: g34,
  });
  assert.equal(legacyInvalida.accion, "escribir");
  assert.equal(legacyInvalida.reemplazar, false,
    "una ruta legacy inválida no es la ruta canónica destino");

  const conflicto = planificarPreparacionSdk({
    archivos: [
      archivo(g34, "/sdk/android.jar"), archivo(a34, "/sdk/android.jar"),
    ],
    descriptor: g34,
  });
  assert.equal(conflicto.ok, false);
  assert.equal(conflicto.accion, "conflicto");
  assert.equal(conflicto.conflictos.length, 1);
  assert.throws(() => planificarPreparacionSdk({ descriptor: { id: "inexistente" } }), /Descriptor desconocido/);
  assert.throws(() => planificarPreparacionSdk({ descriptor: null }), /Descriptor desconocido/);
  assert.throws(() => planificarPreparacionSdk({ descriptor: g34, archivos: {} }), /lista/);

  // Un catálogo sin rutas legacy sigue pudiendo planificar en su ruta canónica.
  const sinLegacy = crearCatalogoSdk({ plataformas: {} });
  const planSinLegacy = planificarPreparacionSdk({
    archivos: [], descriptor: { id: "google-34" }, catalogo: sinLegacy,
  });
  assert.equal(planSinLegacy.accion, "escribir");
  assert.equal(planSinLegacy.rutaCanonica, canonicaG);
});

test("crearSeleccionSdk separa compileSdk de minSdk, targetSdk y runtimeSdk", () => {
  const s = crearSeleccionSdk({
    proyectoId: "proyecto-A", descriptorId: "google-31", compileSdk: 31,
    minSdk: 21, targetSdk: 34, runtimeSdk: 30,
  });
  assert.equal(s.proyectoId, "proyecto-A");
  assert.equal(s.descriptorId, "google-31");
  assert.equal(s.proveedor, "google");
  assert.equal(s.revision, g31.revision);
  assert.equal(s.compileSdk, 31);
  assert.equal(s.minSdk, 21);
  assert.equal(s.targetSdk, 34, "el target puede diferir del compileSdk");
  assert.equal(s.runtimeSdk, 30);
  assert.equal(s.bytes, g31.bytes);
  assert.equal(s.sha256, g31.sha256);
  assert.equal(Object.isFrozen(s), true);

  const sinRuntime = crearSeleccionSdk({
    proyectoId: "B", descriptorId: "apkc-34", compileSdk: 34, minSdk: 23, targetSdk: 23,
  });
  assert.equal(sinRuntime.runtimeSdk, null);
  assert.equal(sinRuntime.proveedor, "apkc");
  assert.notEqual(sinRuntime.sha256, g34.sha256);

  for (const malo of [
    { proyectoId: "", descriptorId: "google-34", compileSdk: 34, minSdk: 21, targetSdk: 34 },
    { proyectoId: "A", descriptorId: "inexistente", compileSdk: 34, minSdk: 21, targetSdk: 34 },
    { proyectoId: "A", descriptorId: "google-34", compileSdk: 33, minSdk: 21, targetSdk: 34 },
    { proyectoId: "A", descriptorId: "google-34", compileSdk: 34, minSdk: 0, targetSdk: 34 },
    { proyectoId: "A", descriptorId: "google-34", compileSdk: 34, minSdk: 30, targetSdk: 29 },
    { proyectoId: "A", descriptorId: "google-34", compileSdk: 34, minSdk: 21, targetSdk: 34, runtimeSdk: 0 },
    { proyectoId: "A", descriptorId: "google-34", compileSdk: 34, minSdk: 21, targetSdk: 34, runtimeSdk: "34" },
    { proyectoId: "A", descriptorId: "google-34", compileSdk: 34.5, minSdk: 21, targetSdk: 34 },
  ]) {
    assert.throws(() => crearSeleccionSdk(malo), TypeError, JSON.stringify(malo));
  }
  const catalogoRaro = {
    ...CATALOGO_SDK,
    porId(id) { return id === "google-34" ? { ...g34, id: "otro" } : CATALOGO_SDK.porId(id); },
  };
  assert.throws(() => crearSeleccionSdk({
    proyectoId: "A", descriptorId: "google-34", compileSdk: 34, minSdk: 21, targetSdk: 34,
    catalogo: catalogoRaro,
  }), /Descriptor SDK desconocido/);
});

test("capturarSdkParaBuild congela la huella y rechaza selecciones manipuladas", () => {
  const s = crearSeleccionSdk({
    proyectoId: "A", descriptorId: "google-34", compileSdk: 34,
    minSdk: 21, targetSdk: 34, runtimeSdk: 33,
  });
  const c = capturarSdkParaBuild(s);
  assert.equal(c.sha256, g34.sha256);
  assert.equal(c.rutaCanonica, CATALOGO_SDK.rutaCanonica(g34));
  assert.equal(Object.isFrozen(c), true);
  assert.throws(() => capturarSdkParaBuild(null), /Selección SDK inválida/);
  assert.throws(() => capturarSdkParaBuild({ ...s, sha256: "0".repeat(64) }), /no coincide/);
  assert.throws(() => capturarSdkParaBuild({ ...s, bytes: s.bytes + 1 }), /no coincide/);
  assert.throws(() => capturarSdkParaBuild({ ...s, proveedor: "apkc" }), /no coincide/);
  assert.throws(() => capturarSdkParaBuild({ ...s, revision: "otra" }), /no coincide/);
  assert.throws(() => capturarSdkParaBuild({ ...s, compileSdk: 33 }), /compileSdk/);
});

test("varias revisiones de una API conviven por huella y la legacy no migra a la revisión equivocada", () => {
  const base = CATALOGO_SDK.porId("google-34");
  const revB = {
    ...base,
    id: "google-34-r2",
    revision: "platform-34-ext8_r01.zip",
    bytes: base.bytes + 7,
    sha256: "b".repeat(64),
    fuente: "https://dl.google.com/android/repository/platform-34-ext8_r01.zip",
    cobertura: { ...base.cobertura },
    capacidades: { ...base.capacidades },
  };
  const multi = crearCatalogoSdk({ descriptores: [base, revB] });
  const canonicaB = multi.rutaCanonica(multi.porId("google-34-r2"));
  const archivosMulti = [
    archivo(base, "/sdk/android.jar"),
    archivo(revB, canonicaB),
  ];
  const inventario = inventariarSdk({ catalogo: multi, archivos: archivosMulti });
  assert.equal(inventario.legacy.length, 1);
  assert.equal(inventario.legacy[0].descriptor.id, "google-34");
  assert.equal(inventario.canonicas.length, 1);
  assert.equal(inventario.canonicas[0].descriptor.id, "google-34-r2");
  assert.equal(inventario.validas.length, 2);

  const planBase = planificarPreparacionSdk({
    archivos: archivosMulti, descriptor: base, catalogo: multi,
  });
  assert.equal(planBase.accion, "migrar");
  assert.equal(planBase.rutaOrigen, "/sdk/android.jar");
  assert.equal(planBase.rutaCanonica, multi.rutaCanonica(multi.porId(base.id)));

  const planRevB = planificarPreparacionSdk({
    archivos: archivosMulti, descriptor: revB, catalogo: multi,
  });
  assert.equal(planRevB.accion, "reutilizar");
  assert.equal(planRevB.rutaCanonica, canonicaB);

  // Si sólo existe la legacy de la revisión base, la revisión B se escribe aparte; no se migra
  // ni se reutiliza el archivo de otra revisión.
  const soloLegacyBase = planificarPreparacionSdk({
    archivos: [archivo(base, "/sdk/android.jar")], descriptor: revB, catalogo: multi,
  });
  assert.equal(soloLegacyBase.accion, "escribir");
  assert.equal(soloLegacyBase.rutaOrigen, null);
  assert.equal(soloLegacyBase.rutaCanonica, canonicaB);
  assert.equal(soloLegacyBase.reemplazar, false);

  // Una canónica B corrupta se marca para reemplazo, sin confundirla con la base.
  const canonicaCorrupta = planificarPreparacionSdk({
    archivos: [{ ruta: canonicaB, bytes: base.bytes, sha256: base.sha256 }],
    descriptor: revB, catalogo: multi,
  });
  assert.equal(canonicaCorrupta.accion, "escribir");
  assert.equal(canonicaCorrupta.reemplazar, true);
  assert.equal(planificarPreparacionSdk({
    archivos: [{ ruta: canonicaB, bytes: base.bytes, sha256: base.sha256 }],
    descriptor: base, catalogo: multi,
  }).accion, "escribir");

  const seleccionB = crearSeleccionSdk({
    proyectoId: "A", descriptorId: "google-34-r2", compileSdk: 34,
    minSdk: 21, targetSdk: 34, catalogo: multi,
  });
  assert.equal(seleccionB.sha256, "b".repeat(64));
  assert.equal(seleccionB.revision, "platform-34-ext8_r01.zip");
  const capturadaB = capturarSdkParaBuild(seleccionB, { catalogo: multi });
  assert.equal(capturadaB.rutaCanonica, canonicaB);
});

test("el registro guarda selecciones por proyecto, las aisla y captura la del build", () => {
  const registro = crearRegistroSeleccionesSdk();
  const a1 = crearSeleccionSdk({
    proyectoId: "A", descriptorId: "google-34", compileSdk: 34,
    minSdk: 21, targetSdk: 34, runtimeSdk: 34,
  });
  const b1 = crearSeleccionSdk({
    proyectoId: "B", descriptorId: "apkc-33", compileSdk: 33,
    minSdk: 23, targetSdk: 33, runtimeSdk: null,
  });
  const guardadaA = registro.guardar(a1);
  const guardadaB = registro.guardar(b1);
  assert.equal(registro.obtener("A"), guardadaA);
  assert.equal(registro.obtener("B"), guardadaB);
  assert.equal(registro.obtener("C"), null);
  assert.equal(guardadaA.sha256, g34.sha256);
  assert.equal(guardadaB.proveedor, "apkc");
  assert.equal(registro.listar().length, 2);
  assert.equal(Object.isFrozen(registro.listar()), true);
  assert.equal(Object.isFrozen(registro.listar()[0]), true);

  const paraBuild = registro.capturarParaBuild("A");
  assert.equal(paraBuild.proyectoId, "A");
  assert.equal(paraBuild.rutaCanonica, CATALOGO_SDK.rutaCanonica(g34));
  assert.equal(paraBuild.minSdk, 21);
  assert.equal(paraBuild.runtimeSdk, 34);
  assert.throws(() => registro.capturarParaBuild("C"), /No hay selección SDK/);

  // Reemplazo de A con otro target no toca B; un guardado inválido no pisa lo anterior.
  const a2 = crearSeleccionSdk({
    proyectoId: "A", descriptorId: "google-34", compileSdk: 34,
    minSdk: 21, targetSdk: 30, runtimeSdk: 30,
  });
  const guardadaA2 = registro.guardar(a2);
  assert.equal(registro.obtener("A"), guardadaA2);
  assert.equal(registro.obtener("A").targetSdk, 30);
  assert.equal(registro.obtener("B"), guardadaB);
  assert.throws(() => registro.guardar({ ...a2, targetSdk: 1 }), /targetSdk no puede ser menor/);
  assert.equal(registro.obtener("A"), guardadaA2, "un guardado inválido no reemplaza la selección previa");

  assert.equal(registro.borrar("A"), true);
  assert.equal(registro.obtener("A"), null);
  assert.equal(registro.borrar("A"), false);
  assert.equal(registro.obtener("B"), guardadaB);
  assert.throws(() => registro.obtener(""), /proyectoId/);
  assert.throws(() => registro.borrar(null), /proyectoId/);
  assert.throws(() => registro.guardar(null), /Selección SDK inválida/);
  assert.equal(Object.isFrozen(registro), true);

  // Dos registros no comparten estado.
  const otro = crearRegistroSeleccionesSdk();
  assert.equal(otro.obtener("B"), null);

  // Si el catálogo cambia tras guardar, capturar para build falla en vez de devolver la copia vieja.
  let version = 0;
  const mutable = {
    ...CATALOGO_SDK,
    porId(id) {
      const base = CATALOGO_SDK.porId(id);
      if (version === 1 && base) return Object.freeze({ ...base, sha256: "0".repeat(64) });
      return base;
    },
  };
  const registroMutable = crearRegistroSeleccionesSdk({ catalogo: mutable });
  registroMutable.guardar(crearSeleccionSdk({
    proyectoId: "M", descriptorId: "google-34", compileSdk: 34,
    minSdk: 21, targetSdk: 34, catalogo: mutable,
  }));
  version = 1;
  assert.throws(() => registroMutable.capturarParaBuild("M"), /no coincide/);
});
