import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION_ESQUEMA_PROYECTO, VERSION_ESQUEMA_ALMACEN, RAIZ_PROYECTOS, RAIZ_LLAVES,
  ORIGEN_LEGACY_PROYECTO, RAICES_COMPARTIDAS, crearIdentidadProyecto, validarIdentidadProyecto,
  actualizarIdentidadProyecto, validarOrigenLegacyProyecto, crearIdentidadProyectoLegacy,
  rutasProyecto, crearAlmacenProyectos,
} from "./almacen-proyectos.mjs";

const ID_A = "123e4567-e89b-42d3-a456-426614174000";
const ID_B = "123e4567-e89b-42d3-a456-426614174001";
const ID_C = "123e4567-e89b-42d3-a456-426614174002";
const ID_D = "123e4567-e89b-42d3-a456-426614174003";
const ID_E = "123e4567-e89b-42d3-a456-426614174004";
const ID_F = "123e4567-e89b-42d3-a456-426614174005";
const ID_G = "123e4567-e89b-42d3-a456-426614174006";
const ID_H = "123e4567-e89b-42d3-a456-426614174007";
const T0 = "2026-12-18T10:00:00.000Z";
const T1 = "2026-12-18T10:05:00.000Z";
const base = (extra = {}) => ({
  package: "com.mi.app", nombre: "Mi app", ...extra,
});

test("crearIdentidadProyecto normaliza UUID, root y ajustes de build con esquema versionado", () => {
  const id = crearIdentidadProyecto(base(), { generarId: () => ID_A, ahora: () => T0 });
  assert.equal(id.version, VERSION_ESQUEMA_PROYECTO);
  assert.equal(id.id, ID_A);
  assert.equal(id.root, RAIZ_PROYECTOS + "/" + ID_A);
  assert.deepEqual(id.build, {
    compileSdk: 34, minSdk: 21, targetSdk: 34, runtimeSdk: null,
    incremental: true, v4: true,
  });
  assert.equal(id.creadoEn, T0);
  assert.equal(id.actualizadoEn, T0);
  assert.equal(Object.isFrozen(id), true);
  assert.equal(Object.isFrozen(id.build), true);

  const mayus = crearIdentidadProyecto(base({ id: ID_A.toUpperCase(), root: "/proyectos/custom//" }), {
    ahora: () => T0,
  });
  assert.equal(mayus.id, ID_A);
  assert.equal(mayus.root, "/proyectos/custom");

  const personalizada = crearIdentidadProyecto(base({
    id: ID_B,
    root: "/proyectos/custom-2",
    build: { compileSdk: 34, minSdk: 24, targetSdk: 31, runtimeSdk: 28, incremental: false, v4: false },
  }), { ahora: () => T0 });
  assert.equal(personalizada.root, "/proyectos/custom-2");
  assert.equal(personalizada.build.compileSdk, 34);
  assert.equal(personalizada.build.targetSdk, 31, "targetSdk puede ser distinto de compileSdk sin superarlo");
  assert.equal(personalizada.build.minSdk, 24);
  assert.equal(personalizada.build.runtimeSdk, 28);
  assert.equal(personalizada.build.incremental, false);
  assert.equal(personalizada.build.v4, false);

  const parcial = crearIdentidadProyecto(base({ build: { minSdk: 23 } }), {
    generarId: () => ID_C, ahora: () => T0,
  });
  assert.equal(parcial.build.minSdk, 23);
  assert.equal(parcial.build.compileSdk, 34, "los ajustes ausentes toman el valor por defecto");

  for (const malo of [
    () => crearIdentidadProyecto({ nombre: "x" }, { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto({ package: "com.x" }, { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto({ package: "Com.X", nombre: "x" }, { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto({ package: "com.1x", nombre: "x" }, { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto({ package: "com.x", nombre: " " }, { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto({ package: "com.x", nombre: "a\u0000b" }, { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto({ package: "com.x", nombre: "x", id: "no-uuid" }, { ahora: () => T0 }),
    () => crearIdentidadProyecto(base(), { generarId: () => "no-uuid", ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "relativo" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: RAIZ_PROYECTOS }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/proyecto" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/x" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/sdk/x" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/deps" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: RAIZ_LLAVES + "/x" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/proyectos/x/../y" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/proyectos/../sdk" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/proyectos/a/./b" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/x/../y" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/x\\y" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ root: "/x\0y" }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ build: { compileSdk: "34" } }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ build: { minSdk: 0 } }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ build: { minSdk: 34, targetSdk: 33 } }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ build: { compileSdk: 33, targetSdk: 34 } }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ build: { runtimeSdk: "34" } }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ build: { incremental: "si" } }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ build: { desconocido: true } }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base({ otro: 1 }), { generarId: () => ID_A, ahora: () => T0 }),
    () => crearIdentidadProyecto(base(), { generarId: () => ID_A, ahora: () => "no-es-fecha" }),
  ]) {
    assert.throws(malo, TypeError);
  }
});

test("la importación legacy exige /proyecto explícito y asigna el root al namespace de proyectos", () => {
  const legado = crearIdentidadProyectoLegacy(base({ id: ID_A, nombre: "Legacy" }), { ahora: () => T0 });
  assert.equal(legado.origenLegacy, ORIGEN_LEGACY_PROYECTO);
  assert.equal(legado.identidad.root, RAIZ_PROYECTOS + "/" + ID_A);
  assert.equal(legado.identidad.nombre, "Legacy");
  assert.equal(Object.isFrozen(legado), true);
  assert.equal(Object.isFrozen(legado.identidad), true);
  assert.equal(validarOrigenLegacyProyecto(), "/proyecto");
  assert.equal(validarOrigenLegacyProyecto("/proyecto"), "/proyecto");
  for (const malo of ["/otro", "/proyecto/", "/sdk", "", null]) {
    assert.throws(() => validarOrigenLegacyProyecto(malo), TypeError);
    assert.throws(() => crearIdentidadProyectoLegacy(base(), {
      generarId: () => ID_B, ahora: () => T0, origenLegacy: malo,
    }), TypeError);
  }
  assert.throws(() => crearIdentidadProyectoLegacy(base({ root: "/proyecto" }), {
    generarId: () => ID_B, ahora: () => T0,
  }), /no acepta root/);
  const heredado = Object.create({ root: "/proyectos/otro" });
  heredado.package = "com.x"; heredado.nombre = "Heredado";
  assert.throws(() => crearIdentidadProyectoLegacy(heredado, {
    generarId: () => ID_B, ahora: () => T0,
  }), TypeError);
  assert.throws(() => crearIdentidadProyectoLegacy(base({ otro: 1 }), {
    generarId: () => ID_B, ahora: () => T0,
  }), /legacy desconocido/);
});

test("validarIdentidadProyecto exige la forma canónica y actualizar conserva id/root/creadoEn", () => {
  const original = crearIdentidadProyecto(base({
    build: { minSdk: 21, compileSdk: 34, targetSdk: 34 },
  }), { generarId: () => ID_A, ahora: () => T0 });
  const copiaJson = JSON.parse(JSON.stringify(original));
  const validada = validarIdentidadProyecto(copiaJson);
  assert.notEqual(validada, original);
  assert.deepEqual(validada, original);
  assert.equal(Object.isFrozen(validada), true);
  assert.equal(Object.isFrozen(validada.build), true);

  const rotos = [
    { ...copiaJson, version: 2 },
    { ...copiaJson, extra: true },
    { ...copiaJson, id: ID_A.toUpperCase() },
    { ...copiaJson, package: "Com.X" },
    { ...copiaJson, nombre: " Mi app" },
    { ...copiaJson, root: "/proyectos/custom/" },
    { ...copiaJson, build: { ...copiaJson.build, v4: "true" } },
    { ...copiaJson, build: { ...copiaJson.build, extra: 1 } },
    (() => { const b = { ...copiaJson.build }; delete b.runtimeSdk; return { ...copiaJson, build: b }; })(),
    { ...copiaJson, creadoEn: "ayer" },
    { ...copiaJson, actualizadoEn: "2026-12-17T10:00:00.000Z" },
    null,
    [],
  ];
  for (const roto of rotos) assert.throws(() => validarIdentidadProyecto(roto), TypeError);

  const nueva = actualizarIdentidadProyecto(original, {
    nombre: "Nueva app", package: "com.nueva.app",
    build: { minSdk: 26, runtimeSdk: 30 },
  }, { ahora: () => T1 });
  assert.equal(nueva.id, original.id);
  assert.equal(nueva.root, original.root);
  assert.equal(nueva.creadoEn, T0);
  assert.equal(nueva.actualizadoEn, T1);
  assert.equal(nueva.nombre, "Nueva app");
  assert.equal(nueva.package, "com.nueva.app");
  assert.equal(nueva.build.minSdk, 26);
  assert.equal(nueva.build.targetSdk, 34, "los campos de build no tocados se conservan");
  assert.equal(nueva.build.runtimeSdk, 30);
  assert.equal(nueva.build.compileSdk, 34);
  assert.equal(original.nombre, "Mi app", "la identidad original es inmutable");
  assert.equal(original.build.minSdk, 21);

  for (const cambio of [
    { id: ID_B }, { root: "/otro" }, { version: 2 },
    { creadoEn: T1 }, { actualizadoEn: T1 }, { desconocido: 1 },
    { package: "Mal" }, { nombre: "" }, { build: { minSdk: 35, targetSdk: 34 } },
    { build: { targetSdk: 35 } }, { build: { compileSdk: 33 } },
  ]) {
    assert.throws(() => actualizarIdentidadProyecto(original, cambio, { ahora: () => T1 }), TypeError);
  }

  // Reloj hacia atrás: actualizadoEn se ancla a creadoEn y el volcado sigue siendo recargable.
  let reloj = T1;
  const almacenReloj = crearAlmacenProyectos({ generarId: () => ID_C, ahora: () => reloj });
  const creado = almacenReloj.crear(base({ nombre: "Reloj" }));
  reloj = T0;
  const retrocedido = almacenReloj.actualizar(creado.id, { nombre: "Reloj atrás" });
  assert.equal(retrocedido.creadoEn, T1);
  assert.equal(retrocedido.actualizadoEn, T1);
  const recargadoReloj = crearAlmacenProyectos({
    estado: JSON.parse(JSON.stringify(almacenReloj.volcar())),
  });
  assert.equal(recargadoReloj.obtener(creado.id).nombre, "Reloj atrás");
  assert.equal(recargadoReloj.obtener(creado.id).actualizadoEn, T1);
});

test("rutasProyecto separa root, llaves privadas y raíces compartidas", () => {
  const id = crearIdentidadProyecto(base(), { generarId: () => ID_A, ahora: () => T0 });
  const rutas = rutasProyecto(id);
  assert.equal(rutas.raiz, id.root);
  assert.equal(rutas.proyecto, id.root);
  assert.equal(rutas.llavesPrivadas, RAIZ_LLAVES + "/" + id.id);
  assert.equal(rutas.llavesPrivadas.startsWith(id.root + "/"), false);
  assert.equal(rutas.sdkCompartido, RAICES_COMPARTIDAS.sdk);
  assert.equal(rutas.dependenciasCompartidas, RAICES_COMPARTIDAS.dependencias);
  assert.equal(rutas.apksCompartidas, "/sdk/instaladas");
  assert.equal(rutas.apksCompartidas.startsWith(rutas.sdkCompartido + "/"), true);
  assert.equal(Object.isFrozen(rutas), true);
  assert.throws(() => rutasProyecto({ ...id, version: 2 }), TypeError);
});

test("crearAlmacenProyectos crea, registra, actualiza y elimina con unicidad de id y root", () => {
  let i = 0;
  const ids = [ID_A, ID_B, ID_A];
  const almacen = crearAlmacenProyectos({
    generarId: () => ids[i++], ahora: () => T0,
  });
  const a = almacen.crear(base({ nombre: "A" }));
  const b = almacen.crear(base({ nombre: "B", root: "/proyectos/b" }));
  assert.equal(a.id, ID_A);
  assert.equal(b.id, ID_B);
  assert.equal(almacen.obtener(ID_A), a);
  assert.equal(almacen.obtener(ID_B), b);
  assert.equal(almacen.obtener("inexistente"), null);
  assert.equal(almacen.obtener(null), null);
  assert.deepEqual(almacen.listar().map((p) => p.id), [ID_A, ID_B]);
  assert.equal(Object.isFrozen(almacen.listar()), true);
  assert.equal(Object.isFrozen(almacen), true);

  assert.throws(() => almacen.crear(base({ nombre: "dup" })), /Proyecto duplicado/);
  assert.throws(() => almacen.crear(base({ nombre: "dup-root", id: ID_C, root: "/proyectos/b" })),
    /root de proyecto duplicado o solapado/);
  assert.throws(() => almacen.crear(base({ nombre: "hijo", id: ID_C, root: "/proyectos/b/hijo" })),
    /root de proyecto duplicado o solapado/);
  assert.throws(() => almacen.crear(base({ nombre: "padre", id: ID_C, root: "/proyectos" })),
    /namespace de proyectos/);
  assert.throws(() => almacen.crear(base({ nombre: "legacy", id: ID_C, root: "/proyecto" })),
    /namespace de proyectos/);

  const c = crearIdentidadProyecto(base({ id: ID_C, nombre: "C", root: "/proyectos/tercero" }), { ahora: () => T0 });
  const registrada = almacen.registrar(c);
  assert.deepEqual(registrada, c);
  assert.equal(almacen.obtener(ID_C), registrada);
  assert.throws(() => almacen.registrar(c), /Proyecto duplicado/);

  const editado = almacen.actualizar(ID_A, { nombre: "A2", build: { targetSdk: 33 } });
  assert.equal(editado.nombre, "A2");
  assert.equal(editado.build.targetSdk, 33);
  assert.equal(almacen.obtener(ID_A), editado);
  assert.throws(() => almacen.actualizar("inexistente", { nombre: "X" }), /Proyecto no encontrado/);

  assert.equal(almacen.eliminar(ID_A), true);
  assert.equal(almacen.obtener(ID_A), null);
  assert.equal(almacen.eliminar(ID_A), false);
  assert.equal(almacen.eliminar("inexistente"), false);
  // El root liberado se puede reutilizar por otro proyecto.
  const reuso = almacen.crear(base({ nombre: "Reuso", id: ID_D, root: RAIZ_PROYECTOS + "/" + ID_A }));
  assert.equal(reuso.id, ID_D);
  assert.equal(reuso.root, RAIZ_PROYECTOS + "/" + ID_A);

  // Solapamiento inverso: existe el hijo y luego se intenta crear/registrar el padre.
  const hijo = almacen.crear(base({ nombre: "Hijo", id: ID_E, root: "/proyectos/padre/hijo" }));
  assert.equal(hijo.root, "/proyectos/padre/hijo");
  assert.throws(() => almacen.crear(base({ nombre: "Padre", id: ID_F, root: "/proyectos/padre" })),
    /solapado/);
  const hijoRegistrado = crearIdentidadProyecto(
    base({ nombre: "Hijo registrado", id: ID_G, root: "/proyectos/otro/hijo" }),
    { ahora: () => T0 },
  );
  almacen.registrar(hijoRegistrado);
  const padreParaRegistrar = crearIdentidadProyecto(
    base({ nombre: "Padre registrado", id: ID_H, root: "/proyectos/otro" }),
    { ahora: () => T0 },
  );
  assert.throws(() => almacen.registrar(padreParaRegistrar), /solapado/);
});

test("las ventanas activas se aíslan y eliminar un proyecto limpia solo las suyas", () => {
  let i = 0;
  const ids = [ID_A, ID_B, ID_C];
  const almacen = crearAlmacenProyectos({ generarId: () => ids[i++], ahora: () => T0 });
  const a = almacen.crear(base({ nombre: "A" }));
  const b = almacen.crear(base({ nombre: "B", root: "/proyectos/b" }));
  assert.equal(almacen.abrirEnVentana("v1", ID_A), a);
  assert.equal(almacen.abrirEnVentana("v2", ID_B), b);
  assert.equal(almacen.activoEnVentana("v1"), a);
  assert.equal(almacen.activoEnVentana("v2"), b);
  assert.equal(almacen.activoEnVentana("v3"), null);
  assert.equal(almacen.abrirEnVentana("v1", ID_B), b);
  assert.equal(almacen.activoEnVentana("v1"), b);
  assert.equal(almacen.activoEnVentana("v2"), b);
  assert.equal(almacen.cerrarVentana("v1"), true);
  assert.equal(almacen.cerrarVentana("v1"), false);
  assert.equal(almacen.activoEnVentana("v1"), null);
  assert.equal(almacen.activoEnVentana("v2"), b);

  almacen.abrirEnVentana("v1", ID_A);
  almacen.abrirEnVentana("v3", ID_A);
  almacen.abrirEnVentana("v4", ID_B);
  assert.equal(almacen.eliminar(ID_A), true);
  assert.equal(almacen.activoEnVentana("v1"), null);
  assert.equal(almacen.activoEnVentana("v3"), null);
  assert.equal(almacen.activoEnVentana("v2"), b);
  assert.equal(almacen.activoEnVentana("v4"), b);
  assert.deepEqual(Object.keys(almacen.volcar().ventanas), ["v2", "v4"],
    "el volcado no puede conservar ventanas colgantes del proyecto eliminado");
  const recargadoVentanas = crearAlmacenProyectos({
    estado: JSON.parse(JSON.stringify(almacen.volcar())),
  });
  assert.equal(recargadoVentanas.activoEnVentana("v2").id, ID_B);
  assert.equal(recargadoVentanas.activoEnVentana("v4").id, ID_B);
  assert.equal(recargadoVentanas.activoEnVentana("v1"), null);

  assert.throws(() => almacen.abrirEnVentana("", ID_B), /ventanaId/);
  assert.throws(() => almacen.abrirEnVentana("v1", "inexistente"), /Proyecto no encontrado/);
  assert.throws(() => almacen.cerrarVentana(" "), /ventanaId/);
  assert.throws(() => almacen.activoEnVentana(null), /ventanaId/);
});

test("volcar y recargar conserva proyectos, ventanas y versión sin compartir referencias", () => {
  let i = 0;
  const ids = [ID_A, ID_B];
  const almacen = crearAlmacenProyectos({ generarId: () => ids[i++], ahora: () => T0 });
  const a = almacen.crear(base({ nombre: "A" }));
  const b = almacen.crear(base({ nombre: "B", root: "/proyectos/b" }));
  almacen.abrirEnVentana("ventana-b", ID_B);
  almacen.abrirEnVentana("__proto__", ID_A);
  almacen.abrirEnVentana("ventana-a", ID_A);
  const estado = almacen.volcar();
  assert.equal(estado.version, VERSION_ESQUEMA_ALMACEN);
  assert.equal(Object.isFrozen(estado), true);
  assert.equal(Object.isFrozen(estado.proyectos), true);
  assert.equal(Object.isFrozen(estado.ventanas), true);
  assert.deepEqual(Object.keys(estado.ventanas), ["__proto__", "ventana-a", "ventana-b"]);
  assert.equal(Object.hasOwn(estado.ventanas, "__proto__"), true);
  assert.equal(Object.getPrototypeOf(estado.ventanas), Object.prototype);
  assert.equal(({}).polluted, undefined);

  const recargado = crearAlmacenProyectos({ estado: JSON.parse(JSON.stringify(estado)), ahora: () => T1 });
  assert.deepEqual(recargado.listar(), [a, b]);
  assert.equal(recargado.obtener(ID_A), recargado.listar()[0]);
  assert.equal(recargado.activoEnVentana("ventana-a").id, ID_A);
  assert.equal(recargado.activoEnVentana("__proto__").id, ID_A);
  assert.equal(recargado.activoEnVentana("ventana-b").id, ID_B);
  assert.deepEqual(recargado.volcar(), estado);
  const editado = recargado.actualizar(ID_A, { nombre: "A recargada" });
  assert.equal(editado.actualizadoEn, T1);
  assert.equal(recargado.activoEnVentana("ventana-a").nombre, "A recargada");
});

test("cargar un estado inválido falla cerrado sin dejar proyectos a medias", () => {
  const a = crearIdentidadProyecto(base({ id: ID_A }), { ahora: () => T0 });
  const b = crearIdentidadProyecto(base({ id: ID_B, root: "/proyectos/b" }), { ahora: () => T0 });
  const valido = { version: VERSION_ESQUEMA_ALMACEN, proyectos: [a, b], ventanas: { v: ID_A } };
  for (const estado of [
    null, {}, { ...valido, version: 2 }, { ...valido, proyectos: "no" },
    { ...valido, proyectos: [a, a] },
    { ...valido, proyectos: [a, { ...b, root: a.root }] },
    { ...valido, proyectos: [a, { ...b, root: a.root + "/hijo" }] },
    { ...valido, proyectos: [{ ...a, version: 2 }] },
    { ...valido, ventanas: [] }, { ...valido, ventanas: { v: "inexistente" } },
    { ...valido, ventanas: { "": ID_A } },
  ]) {
    assert.throws(() => crearAlmacenProyectos({ estado }), TypeError, JSON.stringify(estado));
  }
  const conProto = JSON.parse(JSON.stringify(valido).replace('"v"', '"__proto__"'));
  const cargado = crearAlmacenProyectos({ estado: conProto });
  assert.equal(cargado.activoEnVentana("__proto__").id, ID_A);
});
