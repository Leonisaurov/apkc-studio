import assert from "node:assert/strict";
import test from "node:test";
import {
  VISTAS_WORKSPACE, vistaDesdeHash, hashDeVista, estadoWorkspace, mismoDocumento,
  crearRegistroComandos, coincideAtajo,
} from "./workspace-comandos.mjs";

const doc = (ruta = "/proyecto/MainActivity.java", generacion = 1, proyecto = "p1") =>
  ({ proyecto, ruta, generacion });

test("rutas legacy y regreso; el árbol móvil no es una ruta", () => {
  assert.deepEqual(VISTAS_WORKSPACE, ["crear", "pestana", "vista", "deps", "apps"]);
  for (const vista of VISTAS_WORKSPACE) assert.equal(vistaDesdeHash(hashDeVista(vista)), vista);
  for (const invalido of ["", "#", "#form", "#archivos", "#%70estana", null, {}]) {
    assert.equal(vistaDesdeHash(invalido), "crear");
  }
  const historial = ["#pestana", "#vista"];
  assert.equal(vistaDesdeHash(historial.pop()), "vista");
  assert.deepEqual(estadoWorkspace(vistaDesdeHash(historial.at(-1)), "archivos"),
    { vista: "pestana", superficieMovil: "archivos" });
});

test("identidad exacta: proyecto, ruta y apertura; no basta un nombre", () => {
  assert.equal(mismoDocumento(doc(), doc()), true);
  assert.equal(mismoDocumento(doc(), doc("/otro/MainActivity.java")), false);
  assert.equal(mismoDocumento(doc(), doc(undefined, 2)), false);
  assert.equal(mismoDocumento(doc(), doc(undefined, 1, "p2")), false);
  assert.equal(mismoDocumento(null, null), false);
  assert.equal(mismoDocumento(doc(undefined, -1), doc(undefined, -1)), false);
});

test("IDs duplicados y disponibilidad expresada con razón", async () => {
  let contexto = {};
  const d = { id: "editor.guardar", etiqueta: "Guardar", documento: true, ejecutar: () => 1,
    razon: c => c.soloLectura ? "Documento de solo lectura." : "" };
  assert.throws(() => crearRegistroComandos([d, d]), /duplicado/);
  assert.throws(() => crearRegistroComandos([{ ...d, id: "?" }]), /inválida/);
  const r = crearRegistroComandos([d], { leerContexto: () => contexto });
  assert.equal(r.estado("otro.comando").habilitado, false);
  assert.match(r.estado(d.id).razon, /Abre un documento/);
  contexto = { documento: doc(), soloLectura: true };
  assert.equal((await r.ejecutar(d.id)).razon, "Documento de solo lectura.");
  contexto.soloLectura = false;
  assert.deepEqual(r.listar(), [{ id: d.id, etiqueta: "Guardar", habilitado: true, pendiente: false, razon: "" }]);
});

test("rechaza una llamada creada para otro documento; identifica cambio durante espera", async () => {
  let documento = doc();
  let escrituras = 0;
  let resolver;
  const espera = new Promise(r => { resolver = r; });
  const r = crearRegistroComandos([{ id: "editor.guardar", etiqueta: "Guardar", documento: true,
    ejecutar: async ({ documento: capturado, sigueActivo }) => {
      assert.equal(Object.isFrozen(capturado), true);
      assert.equal(sigueActivo(), true);
      await espera;
      if (!sigueActivo()) return "obsoleto";
      escrituras++;
      return capturado.ruta;
    },
  }], { leerContexto: () => ({ documento }) });
  assert.match((await r.ejecutar("editor.guardar", { documento: doc(undefined, 0) })).razon, /cambió/);
  const guardado = r.ejecutar("editor.guardar", { documento });
  assert.equal(r.estado("editor.guardar").pendiente, true);
  assert.equal((await r.ejecutar("editor.guardar")).pendiente, true);
  documento.generacion++;
  resolver();
  assert.deepEqual(await guardado, { ok: true, valor: "obsoleto" });
  assert.equal(escrituras, 0);
  assert.equal(r.estado("editor.guardar").pendiente, false);
  assert.deepEqual(await r.ejecutar("editor.guardar", { documento }),
    { ok: true, valor: documento.ruta });
  assert.equal(escrituras, 1);
});

test("un error de acción libera la marca de pendiente", async () => {
  const r = crearRegistroComandos([{ id: "proyecto.compilar", etiqueta: "Compilar",
    ejecutar() { throw Error("sin SDK"); } }]);
  await assert.rejects(r.ejecutar("proyecto.compilar"), /sin SDK/);
  assert.equal(r.estado("proyecto.compilar").habilitado, true);
});

test("atajos exactos; IME, AltGraph, repetición y editores protegidos", () => {
  const paleta = { tecla: "p", principal: true, mayus: true };
  const evento = { key: "P", ctrlKey: true, shiftKey: true };
  assert.equal(coincideAtajo(evento, paleta), true);
  assert.equal(coincideAtajo({ ...evento, ctrlKey: false, metaKey: true }, paleta), true);
  for (const distinto of [{ key: "Dead" }, { key: "K" }, { isComposing: true }, { keyCode: 229 },
    { repeat: true }, { defaultPrevented: true }, { metaKey: true }, { ctrlKey: false },
    { shiftKey: false }, { altKey: true }, { getModifierState: key => key === "AltGraph" }]) {
    assert.equal(coincideAtajo({ ...evento, ...distinto }, paleta), false);
  }
  assert.equal(coincideAtajo(evento, paleta, { editable: true }), false);
  assert.equal(coincideAtajo(evento, { ...paleta, enEditable: true }, { editable: true }), true);
  assert.equal(coincideAtajo({ key: "Escape" }, { tecla: "Escape" }), true);
  assert.equal(coincideAtajo({ key: "Escape" }, { tecla: "Escape" }, { editable: true }), false);
});
