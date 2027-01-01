import test from "node:test";
import assert from "node:assert/strict";
import {
  crearAlmacenDocumentos, ESTADOS_AUTOGUARDADO,
  MAX_INTENTOS_VACIADO_POR_DOCUMENTO,
  nombreCanalProyecto, nombreBloqueoProyecto, nombreBloqueoDocumento,
} from "./documentos-proyecto.mjs";
import { fusionar } from "./fusion.js";

function crearTemporizadores() {
  let siguiente = 0;
  const tareas = new Map();
  const programaciones = [];
  return {
    programar(fn, ms) {
      const id = ++siguiente;
      tareas.set(id, { fn, ms });
      programaciones.push({ id, ms });
      return id;
    },
    cancelar(id) { tareas.delete(id); },
    pendientes() { return tareas.size; },
    programaciones,
    async avanzar() {
      const actuales = [...tareas.values()];
      tareas.clear();
      for (const tarea of actuales) await tarea.fn();
    },
  };
}

function crearRemoto() {
  const archivos = new Map();
  const escrituras = [];
  let errorLectura = null;
  let errorEscritura = null;
  let conflictoEscritura = null;
  let antesDeEscribir = null;
  let antesDeLeer = null;
  const remoto = {
    archivos, escrituras,
    setArchivo(ruta, revision, texto) { archivos.set(ruta, { revision, texto }); },
    setErrorLectura(v) { errorLectura = v; },
    setErrorEscritura(v) { errorEscritura = v; },
    setConflictoEscritura(v) { conflictoEscritura = v; },
    setAntesDeEscribir(fn) { antesDeEscribir = fn; },
    setAntesDeLeer(fn) { antesDeLeer = fn; },
    leerRemoto: async (ruta) => {
      if (antesDeLeer) await antesDeLeer(ruta);
      if (errorLectura) throw new Error(errorLectura);
      const actual = archivos.get(ruta);
      return actual ? { revision: actual.revision, texto: actual.texto } : null;
    },
    escribir: async (ruta, texto, opciones) => {
      escrituras.push({ ruta, texto, opciones });
      if (antesDeEscribir) await antesDeEscribir(ruta, texto, opciones);
      if (errorEscritura) return { ok: false, error: errorEscritura };
      if (conflictoEscritura) {
        return { ok: false, conflicto: true, motivo: "conflicto devuelto por el adaptador",
          remoto: conflictoEscritura };
      }
      const actual = archivos.get(ruta);
      if (actual && actual.revision !== opciones.revisionEsperada) {
        return { ok: false, conflicto: true, motivo: "la revisión remota cambió",
          remoto: { revision: actual.revision, texto: actual.texto } };
      }
      archivos.set(ruta, { revision: opciones.revision, texto });
      return { ok: true };
    },
  };
  return remoto;
}

function crearEntorno(extra = {}) {
  const remoto = crearRemoto();
  const timers = crearTemporizadores();
  let secuencia = 1;
  const generarRevision = extra.generarRevision || (() => "r" + (++secuencia));
  const store = crearAlmacenDocumentos({
    proyectoId: extra.proyectoId || "proyecto-uuid-1",
    ventanaId: extra.ventanaId || "ventana-1",
    leerRemoto: remoto.leerRemoto,
    escribir: remoto.escribir,
    generarRevision,
    programar: timers.programar,
    cancelar: timers.cancelar,
    debounceMs: extra.debounceMs === undefined ? 500 : extra.debounceMs,
  });
  return { store, remoto, timers };
}

test("abrir, activar, pestanas y cerrar con validación de documento sucio", () => {
  const { store, timers } = crearEntorno();
  const a = store.abrir({ ruta: "/proyecto/A.java", texto: "hola", revision: "r1" });
  assert.equal(a.sucio, false);
  assert.deepEqual(a.seleccion, [0, 0]);
  assert.deepEqual(a.scroll, [0, 0]);
  assert.equal(Object.isFrozen(a), true);
  const b = store.abrir({ ruta: "/proyecto/B.xml", texto: "<x/>", revision: "r2" });
  assert.equal(b.ruta, "/proyecto/B.xml");
  assert.deepEqual(store.pestanas(), ["/proyecto/A.java", "/proyecto/B.xml"]);
  assert.equal(store.activa(), "/proyecto/B.xml");
  assert.equal(Object.isFrozen(store.pestanas()), true);

  // Reabrir no pisa el buffer vigente y solo activa.
  const reabierto = store.abrir({ ruta: "/proyecto/A.java", texto: "otro", revision: "r9" });
  assert.equal(reabierto.texto, "hola");
  assert.equal(reabierto.revision, "r1");
  assert.equal(store.activa(), "/proyecto/A.java");
  assert.equal(store.activar("/proyecto/B.xml").ruta, "/proyecto/B.xml");
  assert.equal(store.estado("/proyecto/A.java").texto, "hola");
  assert.equal(store.estado("/proyecto/noexiste"), null);
  assert.equal(store.listar().length, 2);

  store.cambiarTexto("/proyecto/B.xml", "<y/>");
  const rechazado = store.cerrar("/proyecto/B.xml");
  assert.equal(rechazado.ok, false);
  assert.equal(rechazado.motivo, "cambios sin guardar");
  assert.equal(store.estado("/proyecto/B.xml").texto, "<y/>");
  assert.equal(timers.pendientes(), 1);

  const forzado = store.cerrar("/proyecto/B.xml", { forzar: true });
  assert.equal(forzado.ok, true);
  assert.equal(forzado.activa, "/proyecto/A.java");
  assert.deepEqual(store.pestanas(), ["/proyecto/A.java"]);
  assert.equal(timers.pendientes(), 0);
  assert.equal(store.cerrar("/proyecto/B.xml").ok, false);
  const cerrado = store.cerrar("/proyecto/A.java");
  assert.equal(cerrado.ok, true);
  assert.equal(cerrado.activa, null);
});

test("cambiarTexto registra historial, deshacer/rehacer y cursores sin ensuciar", () => {
  const { store, timers } = crearEntorno();
  store.abrir({ ruta: "/proyecto/Main.java", texto: "uno\ndos\n", revision: "r1" });
  const movido = store.moverCursor("/proyecto/Main.java", {
    seleccion: [1, 3], scroll: [0, 4],
  });
  assert.deepEqual(movido.seleccion, [1, 3]);
  assert.deepEqual(movido.scroll, [0, 4]);
  assert.equal(movido.sucio, false);
  assert.equal(timers.pendientes(), 0);
  assert.throws(() => store.moverCursor("/proyecto/Main.java", { seleccion: [-1, 2] }), TypeError);
  assert.throws(() => store.moverCursor("/proyecto/Main.java", { scroll: [1] }), TypeError);
  assert.throws(() => store.moverCursor("/proyecto/Main.java", { seleccion: [5, 1] }), TypeError);
  assert.throws(() => store.moverCursor("/proyecto/Main.java", { seleccion: [100, 200] }),
    /superar la longitud/);
  const cursor = store.moverCursor("/proyecto/Main.java", {
    seleccion: [0, 8], scroll: [100, 200],
  });
  assert.deepEqual(cursor.seleccion, [0, 8]);
  assert.deepEqual(cursor.scroll, [100, 200]);

  const editado = store.cambiarTexto("/proyecto/Main.java", "uno\nDOS\ntres\n", {
    seleccion: [4, 7], scroll: [1, 2],
  });
  assert.equal(editado.sucio, true);
  assert.equal(editado.texto, "uno\nDOS\ntres\n");
  assert.deepEqual(editado.seleccion, [4, 7]);
  assert.equal(store.estadoAutoguardado().estado, "pendiente");
  assert.equal(timers.pendientes(), 1);
  assert.equal(timers.programaciones.at(-1).ms, 500);

  const deshecho = store.deshacer("/proyecto/Main.java");
  assert.equal(deshecho.cambiado, true);
  assert.equal(deshecho.texto, "uno\ndos\n");
  assert.equal(store.estado("/proyecto/Main.java").sucio, false);
  assert.equal(timers.pendientes(), 0);
  assert.equal(store.estado("/proyecto/Main.java").revision, "r1");
  assert.equal(store.estadoAutoguardado().estado, "inactivo");

  const rehecho = store.rehacer("/proyecto/Main.java");
  assert.equal(rehecho.cambiado, true);
  assert.equal(rehecho.texto, "uno\nDOS\ntres\n");
  assert.equal(store.estado("/proyecto/Main.java").sucio, true);
  assert.equal(timers.pendientes(), 1);
  assert.equal(store.rehacer("/proyecto/Main.java").cambiado, false);

  const igual = store.cambiarTexto("/proyecto/Main.java", "uno\nDOS\ntres\n");
  assert.equal(igual.sucio, true);
  assert.equal(store.estado("/proyecto/Main.java").texto, "uno\nDOS\ntres\n");
});

test("guardar limpio no escribe; guardar con cambios actualiza base, revisión y export", async () => {
  const { store, remoto } = crearEntorno();
  remoto.setArchivo("/proyecto/A.java", "r1", "base");
  store.abrir({ ruta: "/proyecto/A.java", texto: "base", revision: "r1" });
  const limpio = await store.guardar("/proyecto/A.java");
  assert.equal(limpio.ok, true);
  assert.equal(limpio.estado, "sin-cambios");
  assert.equal(remoto.escrituras.length, 0);

  store.cambiarTexto("/proyecto/A.java", "base2");
  const sucio = store.exportar();
  assert.equal(sucio.ok, false);
  assert.equal(sucio.estado, "sucio");
  assert.deepEqual(sucio.sucios, ["/proyecto/A.java"]);

  const guardado = await store.guardar("/proyecto/A.java");
  assert.equal(guardado.ok, true);
  assert.equal(guardado.estado, "guardado");
  assert.equal(guardado.revision, "r2");
  assert.equal(remoto.escrituras.length, 1);
  assert.equal(remoto.escrituras[0].texto, "base2");
  assert.deepEqual(remoto.escrituras[0].opciones, {
    proyectoId: "proyecto-uuid-1", ventanaId: "ventana-1",
    revision: "r2", revisionEsperada: "r1",
  });
  const estado = store.estado("/proyecto/A.java");
  assert.equal(estado.sucio, false);
  assert.equal(estado.guardado, "base2");
  assert.equal(estado.revision, "r2");
  assert.equal(store.estadoAutoguardado().estado, "guardado");
  assert.deepEqual(remoto.archivos.get("/proyecto/A.java"),
    { revision: "r2", texto: "base2" });

  const exportado = store.exportar();
  assert.equal(exportado.ok, true);
  assert.equal(exportado.proyectoId, "proyecto-uuid-1");
  assert.equal(exportado.ventanaId, "ventana-1");
  assert.equal(Object.isFrozen(exportado), true);
  assert.equal(exportado.documentos[0].texto, "base2");
  assert.equal(exportado.documentos[0].revision, "r2");
});

test("guardar fusiona cambios remotos disjuntos y no escribe si hay conflicto", async () => {
  let secuencia = 10;
  const { store, remoto } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  const base = "uno\ndos\ntres\n";
  const local = "uno\ndos\ntres\nlocal\n";
  const suyo = "remoto\nuno\ndos\ntres\n";
  remoto.setArchivo(ruta, "r1", base);
  store.abrir({ ruta, texto: base, revision: "r1" });
  store.cambiarTexto(ruta, local);
  remoto.setArchivo(ruta, "r2", suyo);
  const fusion = fusionar(base, local, suyo);
  assert.equal(fusion.estado, "auto");
  const resultado = await store.guardar(ruta);
  assert.equal(resultado.ok, true);
  assert.equal(resultado.fusionada, true);
  assert.equal(resultado.texto, fusion.texto);
  assert.equal(remoto.escrituras.length, 1);
  assert.equal(remoto.escrituras[0].texto, fusion.texto);
  assert.equal(remoto.escrituras[0].opciones.revisionEsperada, "r2");
  assert.equal(remoto.escrituras[0].opciones.revision, "g11");
  assert.equal(resultado.revision, "g11");
  assert.equal(store.estado(ruta).guardado, fusion.texto);
  assert.equal(store.estado(ruta).sucio, false);
  assert.equal(remoto.archivos.get(ruta).texto, fusion.texto);

  // Conflicto real: no se llama a escribir y el buffer local sigue sucio e intacto.
  const ruta2 = "/proyecto/B.java";
  const base2 = "uno\ndos\ntres\n";
  const local2 = "uno\nMIO\ntres\n";
  const suyo2 = "uno\nSUYO\ntres\n";
  remoto.setArchivo(ruta2, "r1", base2);
  store.abrir({ ruta: ruta2, texto: base2, revision: "r1" });
  store.cambiarTexto(ruta2, local2);
  remoto.setArchivo(ruta2, "r2", suyo2);
  const antes = remoto.escrituras.length;
  const conflicto = await store.guardar(ruta2);
  assert.equal(conflicto.ok, false);
  assert.equal(conflicto.estado, "conflicto");
  assert.equal(conflicto.conflictos.length > 0, true);
  assert.equal(remoto.escrituras.length, antes, "no se escribe sobre el remoto en conflicto");
  assert.equal(remoto.archivos.get(ruta2).texto, suyo2);
  const est2 = store.estado(ruta2);
  assert.equal(est2.texto, local2);
  assert.equal(est2.guardado, base2);
  assert.equal(est2.revision, "r1");
  assert.equal(est2.sucio, true);
  assert.equal(store.estadoAutoguardado().estado, "conflicto");
});

test("guardar propaga errores de lectura/escritura y conflicto del adaptador sin perder buffer", async () => {
  const { store, remoto } = crearEntorno();
  const ruta = "/proyecto/C.java";
  remoto.setArchivo(ruta, "r1", "a");
  store.abrir({ ruta, texto: "a", revision: "r1" });
  store.cambiarTexto(ruta, "b");

  remoto.setErrorLectura("EIO-lectura");
  const errLectura = await store.guardar(ruta);
  assert.equal(errLectura.ok, false);
  assert.equal(errLectura.estado, "error");
  assert.match(errLectura.motivo, /EIO-lectura/);
  assert.equal(remoto.escrituras.length, 0);
  assert.equal(store.estado(ruta).texto, "b");
  assert.equal(store.estado(ruta).sucio, true);
  remoto.setErrorLectura(null);

  remoto.setErrorEscritura("cuota");
  const errEscritura = await store.guardar(ruta);
  assert.equal(errEscritura.ok, false);
  assert.equal(errEscritura.estado, "error");
  assert.match(errEscritura.motivo, /cuota/);
  assert.equal(store.estado(ruta).revision, "r1");
  assert.equal(store.estado(ruta).guardado, "a");
  assert.equal(store.estadoAutoguardado().estado, "error");
  remoto.setErrorEscritura(null);

  remoto.setConflictoEscritura({ revision: "r9", texto: "otro" });
  const carrera = await store.guardar(ruta);
  assert.equal(carrera.ok, false);
  assert.equal(carrera.estado, "conflicto");
  assert.deepEqual(carrera.remoto, { revision: "r9", texto: "otro" });
  assert.equal(store.estado(ruta).guardado, "a");
  assert.equal(store.estado(ruta).sucio, true);
  remoto.setConflictoEscritura(null);

  const ok = await store.guardar(ruta);
  assert.equal(ok.ok, true);
  assert.equal(store.estado(ruta).sucio, false);
  assert.equal(remoto.archivos.get(ruta).texto, "b");
});

test("autoguardado con debounce, cancelación al volver al texto guardado, error y vaciado", async () => {
  const { store, remoto, timers } = crearEntorno({ debounceMs: 300 });
  const ruta = "/proyecto/A.java";
  remoto.setArchivo(ruta, "r1", "v0");
  store.abrir({ ruta, texto: "v0", revision: "r1" });

  store.cambiarTexto(ruta, "v1");
  assert.equal(timers.pendientes(), 1);
  assert.equal(timers.programaciones.at(-1).ms, 300);
  assert.equal(store.estadoAutoguardado().estado, "pendiente");
  store.cambiarTexto(ruta, "v2");
  assert.equal(timers.pendientes(), 1, "la edición cancela el temporizador anterior");
  assert.equal(timers.programaciones.length, 2);
  assert.equal(store.estadoAutoguardado().estado, "pendiente");
  await timers.avanzar();
  assert.equal(store.estado(ruta).guardado, "v2");
  assert.equal(store.estado(ruta).sucio, false);
  assert.equal(store.estadoAutoguardado().estado, "guardado");
  assert.equal(remoto.archivos.get(ruta).texto, "v2");
  assert.equal(remoto.escrituras.length, 1);

  store.cambiarTexto(ruta, "v3");
  assert.equal(timers.pendientes(), 1);
  store.cambiarTexto(ruta, "v2");
  assert.equal(timers.pendientes(), 0, "volver al guardado cancela el autoguardado");
  assert.equal(store.estado(ruta).sucio, false);
  assert.equal(store.estadoAutoguardado().estado, "inactivo");
  await timers.avanzar();
  assert.equal(remoto.escrituras.length, 1);

  store.cambiarTexto(ruta, "v4");
  remoto.setErrorEscritura("cuota");
  await timers.avanzar();
  assert.equal(store.estadoAutoguardado().estado, "error");
  assert.match(store.estadoAutoguardado().motivo, /cuota/);
  assert.equal(store.estado(ruta).sucio, true);
  assert.equal(remoto.escrituras.length, 2);
  remoto.setErrorEscritura(null);

  store.cambiarTexto(ruta, "v5");
  assert.equal(timers.pendientes(), 1);
  const vaciado = await store.vaciarAutoguardado();
  assert.equal(vaciado.length, 1);
  assert.equal(vaciado[0].ok, true);
  assert.equal(timers.pendientes(), 0);
  assert.equal(remoto.archivos.get(ruta).texto, "v5");
  assert.equal(store.estado(ruta).sucio, false);
});

test("recibirRemoto adopta limpio, fusiona sucio sin pisar y se niega en conflicto", async () => {
  const { store, remoto, timers } = crearEntorno();
  const ruta = "/proyecto/A.java";
  const base = "uno\ndos\ntres\n";
  remoto.setArchivo(ruta, "r1", base);
  store.abrir({ ruta, texto: base, revision: "r1" });

  remoto.setArchivo(ruta, "r2", "nuevo\n");
  const limpio = store.recibirRemoto({ ruta, revision: "r2", texto: "nuevo\n" });
  assert.equal(limpio.aplicado, true);
  assert.equal(limpio.fusion, false);
  assert.equal(limpio.sucio, false);
  assert.equal(store.estado(ruta).texto, "nuevo\n");
  assert.equal(store.estado(ruta).guardado, "nuevo\n");
  assert.equal(store.estado(ruta).revision, "r2");
  assert.equal(store.recibirRemoto({ ruta, revision: "r2", texto: "nuevo\n" }).aplicado, false);

  const mismaRev = store.recibirRemoto({ ruta, revision: "r2", texto: "distinto\n" });
  assert.equal(mismaRev.aplicado, false);
  assert.equal(mismaRev.conflicto, true);
  assert.equal(store.estado(ruta).texto, "nuevo\n");

  const ruta2 = "/proyecto/B.java";
  const suyo = "remoto\nuno\ndos\ntres\n";
  const local = "uno\ndos\ntres\nlocal\n";
  remoto.setArchivo(ruta2, "r1", base);
  store.abrir({ ruta: ruta2, texto: base, revision: "r1" });
  store.cambiarTexto(ruta2, local);
  remoto.setArchivo(ruta2, "r2", suyo);
  const fusion = fusionar(base, local, suyo);
  const fusionado = store.recibirRemoto({ ruta: ruta2, revision: "r2", texto: suyo });
  assert.equal(fusionado.aplicado, true);
  assert.equal(fusionado.fusion, true);
  assert.equal(fusionado.texto, fusion.texto);
  assert.equal(fusionado.sucio, true);
  assert.equal(store.estado(ruta2).guardado, suyo);
  assert.equal(store.estado(ruta2).revision, "r2");
  assert.equal(store.estado(ruta2).texto, fusion.texto);
  assert.equal(timers.pendientes(), 1);
  await timers.avanzar();
  assert.equal(remoto.archivos.get(ruta2).texto, fusion.texto);
  assert.equal(store.estado(ruta2).sucio, false);

  const ruta3 = "/proyecto/C.java";
  remoto.setArchivo(ruta3, "r1", base);
  store.abrir({ ruta: ruta3, texto: base, revision: "r1" });
  store.cambiarTexto(ruta3, "uno\nMIO\ntres\n");
  remoto.setArchivo(ruta3, "r2", "uno\nSUYO\ntres\n");
  const choque = store.recibirRemoto({
    ruta: ruta3, revision: "r2", texto: "uno\nSUYO\ntres\n",
  });
  assert.equal(choque.aplicado, false);
  assert.equal(choque.conflicto, true);
  assert.equal(choque.conflictos.length > 0, true);
  assert.equal(store.estado(ruta3).texto, "uno\nMIO\ntres\n");
  assert.equal(store.estado(ruta3).guardado, base);
  assert.equal(store.estadoAutoguardado().estado, "conflicto");

  assert.equal(store.recibirRemoto({ ruta: "/proyecto/N.java", revision: "r1", texto: "x" }).aplicado,
    false);
  assert.throws(() => store.recibirRemoto({ ruta, revision: "r2", texto: "x", extra: true }),
    /Campo remoto desconocido/);
});

test("un guardado en curso se comparte y no duplica escrituras", async () => {
  const { store, remoto } = crearEntorno();
  const ruta = "/proyecto/A.java";
  remoto.setArchivo(ruta, "r1", "a");
  store.abrir({ ruta, texto: "a", revision: "r1" });
  store.cambiarTexto(ruta, "b");
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  remoto.setAntesDeEscribir(() => bloqueo);
  const p1 = store.guardar(ruta);
  assert.equal(store.estadoAutoguardado().estado, "guardando");
  assert.equal(store.exportar().ok, false);
  assert.equal(store.exportar().estado, "guardando");
  const p2 = store.guardar(ruta);
  assert.equal(p2, p1);
  soltar();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(remoto.escrituras.length, 1);
  assert.equal(store.estado(ruta).sucio, false);
  assert.equal(store.exportar().ok, true);
});

test("editar durante un guardado encola otro y no devuelve ok viejo", async () => {
  let secuencia = 0;
  const { store, remoto } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  remoto.setArchivo(ruta, "r1", "a");
  store.abrir({ ruta, texto: "a", revision: "r1" });
  store.cambiarTexto(ruta, "b");
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeLeer(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const p1 = store.guardar(ruta);
  store.cambiarTexto(ruta, "c");
  const p2 = store.guardar(ruta);
  assert.notEqual(p2, p1);
  soltar();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.ok, true);
  assert.equal(r1.texto, "b");
  assert.equal(r2.ok, true);
  assert.equal(r2.texto, "c");
  assert.equal(remoto.escrituras.length, 2);
  assert.equal(remoto.escrituras[0].texto, "b");
  assert.equal(remoto.escrituras[1].texto, "c");
  assert.equal(remoto.archivos.get(ruta).texto, "c");
  assert.equal(store.estado(ruta).texto, "c");
  assert.equal(store.estado(ruta).guardado, "c");
  assert.equal(store.estado(ruta).sucio, false);
});

test("cierre y reapertura durante un guardado no corrompen el documento nuevo", async () => {
  let secuencia = 0;
  const { store, remoto, timers } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  remoto.setArchivo(ruta, "r1", "a");
  store.abrir({ ruta, texto: "a", revision: "r1" });
  store.cambiarTexto(ruta, "b");
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeLeer(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const p1 = store.guardar(ruta);
  await Promise.resolve();
  assert.equal(store.cerrar(ruta, { forzar: true }).ok, true);
  remoto.setArchivo(ruta, "r1", "c");
  store.abrir({ ruta, texto: "c", revision: "r1" });
  store.cambiarTexto(ruta, "d");
  const p2 = store.guardar(ruta);
  assert.notEqual(p2, p1);
  const r2 = await p2;
  assert.equal(r2.ok, true);
  assert.equal(r2.texto, "d");
  assert.equal(remoto.archivos.get(ruta).texto, "d");
  assert.equal(store.estado(ruta).texto, "d");
  assert.equal(store.estado(ruta).guardado, "d");
  assert.equal(store.estado(ruta).sucio, false);
  soltar();
  const r1 = await p1;
  assert.equal(r1.ok, false);
  assert.equal(r1.estado, "cerrado");
  assert.equal(remoto.archivos.get(ruta).texto, "d", "el guardado viejo no pisa el nuevo");
  assert.equal(store.estado(ruta).texto, "d");
  assert.equal(store.estado(ruta).guardado, "d");
  assert.equal(store.estadoAutoguardado().estado, "guardado");
  assert.equal(timers.pendientes(), 0);
});

test("vaciarAutoguardado guarda también lo editado durante un guardado en curso", async () => {
  let secuencia = 0;
  const { store, remoto, timers } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  remoto.setArchivo(ruta, "r1", "a");
  store.abrir({ ruta, texto: "a", revision: "r1" });
  store.cambiarTexto(ruta, "b");
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeLeer(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const p1 = store.guardar(ruta);
  store.cambiarTexto(ruta, "c");
  const vaciado = store.vaciarAutoguardado();
  soltar();
  const [r1, resultados] = await Promise.all([p1, vaciado]);
  assert.equal(r1.ok, true);
  assert.equal(resultados.length >= 1, true);
  assert.equal(resultados.at(-1).ok, true);
  assert.equal(resultados.at(-1).texto, "c");
  assert.equal(remoto.archivos.get(ruta).texto, "c");
  assert.equal(store.estado(ruta).texto, "c");
  assert.equal(store.estado(ruta).guardado, "c");
  assert.equal(store.estado(ruta).sucio, false);
  assert.equal(timers.pendientes(), 0);
  assert.equal(store.exportar().ok, true);
});

test("recibirRemoto durante un guardado no deja pisar la revisión recibida", async () => {
  let secuencia = 0;
  const { store, remoto } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  const base = "uno\ndos\ntres\n";
  const local = "uno\ndos\ntres\nlocal\n";
  const remotoTexto = "remoto\nuno\ndos\ntres\n";
  remoto.setArchivo(ruta, "r1", base);
  store.abrir({ ruta, texto: base, revision: "r1" });
  store.cambiarTexto(ruta, local);
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeLeer(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const p1 = store.guardar(ruta);
  remoto.setArchivo(ruta, "r2", remotoTexto);
  const recibido = store.recibirRemoto({ ruta, revision: "r2", texto: remotoTexto });
  assert.equal(recibido.aplicado, true);
  assert.equal(recibido.fusion, true);
  assert.equal(store.estado(ruta).revision, "r2");
  soltar();
  const resultado = await p1;
  assert.equal(resultado.ok, false);
  assert.equal(resultado.estado, "conflicto");
  assert.equal(store.estado(ruta).revision, "r2", "no se pisa la revisión recibida");
  assert.equal(remoto.archivos.get(ruta).revision, "r2");
  assert.equal(remoto.archivos.get(ruta).texto, remotoTexto);
});

test("vaciar espera un guardado en curso aunque el buffer ya esté revertido", async () => {
  let secuencia = 0;
  const { store, remoto, timers } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  remoto.setArchivo(ruta, "r1", "a");
  store.abrir({ ruta, texto: "a", revision: "r1" });
  store.cambiarTexto(ruta, "b");
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeLeer(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const p1 = store.guardar(ruta);
  store.cambiarTexto(ruta, "a");
  assert.equal(store.estado(ruta).sucio, false);
  const vaciado = store.vaciarAutoguardado();
  soltar();
  await p1;
  const resultados = await vaciado;
  assert.equal(resultados.length >= 1, true);
  assert.equal(resultados.at(-1).ok, true);
  assert.equal(resultados.at(-1).texto, "a");
  assert.equal(remoto.archivos.get(ruta).texto, "a");
  assert.equal(store.estado(ruta).texto, "a");
  assert.equal(store.estado(ruta).guardado, "a");
  assert.equal(store.estado(ruta).sucio, false);
  assert.equal(store.estadoAutoguardado().estado, "guardado");
  assert.equal(timers.pendientes(), 0);
  assert.equal(store.exportar().ok, true);
});

test("cerrar se niega mientras hay un guardado en curso aunque el buffer esté limpio", async () => {
  let secuencia = 0;
  const { store, remoto } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  remoto.setArchivo(ruta, "r1", "a");
  store.abrir({ ruta, texto: "a", revision: "r1" });
  store.cambiarTexto(ruta, "b");
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeLeer(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const p1 = store.guardar(ruta);
  store.cambiarTexto(ruta, "a");
  assert.equal(store.estado(ruta).sucio, false);
  const rechazado = store.cerrar(ruta);
  assert.equal(rechazado.ok, false);
  assert.equal(rechazado.motivo, "guardado en curso");
  assert.equal(store.estado(ruta).texto, "a");
  soltar();
  await p1;
  assert.equal(store.estado(ruta).revision, "g1");
  const restaurado = await store.guardar(ruta);
  assert.equal(restaurado.ok, true);
  assert.equal(remoto.archivos.get(ruta).texto, "a");
  assert.equal(store.estado(ruta).sucio, false);
  assert.equal(store.cerrar(ruta).ok, true);
});

test("la cadena de guardado y exportación no ocultan un conflicto previo", async () => {
  let secuencia = 0;
  const { store, remoto } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  const base = "uno\ndos\ntres\n";
  const local = "uno\nMIO\ntres\n";
  const suyo = "uno\nSUYO\ntres\n";
  remoto.setArchivo(ruta, "r1", base);
  store.abrir({ ruta, texto: base, revision: "r1" });
  store.cambiarTexto(ruta, local);
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeLeer(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const p1 = store.guardar(ruta);
  remoto.setArchivo(ruta, "r2", suyo);
  store.cambiarTexto(ruta, base);
  assert.equal(store.estado(ruta).sucio, false);
  const p2 = store.guardar(ruta);
  soltar();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.ok, false);
  assert.equal(r1.estado, "conflicto");
  assert.equal(r2.ok, false);
  assert.equal(r2.estado, "conflicto");
  assert.equal(store.estadoAutoguardado().estado, "conflicto");
  const exportado = store.exportar();
  assert.equal(exportado.ok, false);
  assert.equal(exportado.estado, "conflicto");
  assert.equal(remoto.archivos.get(ruta).texto, suyo);
});

test("conflictos se conservan por documento y descarte explícito reabre export", async () => {
  let secuencia = 0;
  const { store, remoto } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const a = "/proyecto/A.java";
  const b = "/proyecto/B.java";
  const base = "uno\ndos\ntres\n";
  const local = "uno\nMIO\ntres\n";
  const suyo = "uno\nSUYO\ntres\n";
  remoto.setArchivo(a, "r1", base);
  store.abrir({ ruta: a, texto: base, revision: "r1" });
  store.cambiarTexto(a, local);
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeLeer(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const p1 = store.guardar(a);
  remoto.setArchivo(a, "r2", suyo);
  store.cambiarTexto(a, base);
  const p2 = store.guardar(a);
  soltar();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.estado, "conflicto");
  assert.equal(r2.estado, "conflicto");
  assert.equal(store.exportar().ok, false);
  assert.equal(store.cerrar(a).motivo, "conflicto pendiente");

  // Guardar B no limpia el conflicto de A ni permite exportar.
  remoto.setArchivo(b, "r1", "b");
  store.abrir({ ruta: b, texto: "b", revision: "r1" });
  store.cambiarTexto(b, "b2");
  const guardadoB = await store.guardar(b);
  assert.equal(guardadoB.ok, true);
  assert.equal(store.estadoAutoguardado().estado, "conflicto");
  assert.equal(store.estadoAutoguardado().ruta, a);
  const exportado = store.exportar();
  assert.equal(exportado.ok, false);
  assert.equal(exportado.estado, "conflicto");
  assert.equal(exportado.ruta, a);
  assert.deepEqual(exportado.rutas, [a]);

  // Un reintento limpio de A no oculta el conflicto ni permite compilar/exportar.
  const escriturasAntes = remoto.escrituras.length;
  const reintento = await store.guardar(a);
  assert.equal(reintento.ok, false);
  assert.equal(reintento.estado, "conflicto");
  assert.equal(remoto.escrituras.length, escriturasAntes, "no escribe con conflicto");
  assert.equal(store.exportar().estado, "conflicto");
  assert.equal(store.estadoAutoguardado().estado, "conflicto");
  const vaciado = await store.vaciarAutoguardado();
  assert.equal(vaciado.length >= 1, true);
  assert.equal(vaciado[0].ok, false);
  assert.equal(vaciado[0].estado, "conflicto");
  assert.equal(remoto.escrituras.length, escriturasAntes, "vaciar no escribe con conflicto");
  assert.equal(store.exportar().estado, "conflicto");

  const descartado = store.descartarConflicto(a);
  assert.equal(descartado.ok, true);
  assert.equal(descartado.estado, "descartado");
  assert.equal(descartado.revision, "r2");
  assert.equal(store.estado(a).texto, suyo);
  assert.equal(store.estado(a).guardado, suyo);
  assert.equal(store.estado(a).sucio, false);
  const final = store.exportar();
  assert.equal(final.ok, true);
  assert.equal(final.documentos.find((d) => d.ruta === a).texto, suyo);
  assert.equal(final.documentos.find((d) => d.ruta === b).texto, "b2");
  assert.equal(store.descartarConflicto(a).ok, false);
  const limpio = await store.guardar(a);
  assert.equal(limpio.ok, true);
  assert.equal(limpio.estado, "sin-cambios");
});

test("sin remoto conocido no se resuelve ni se limpia el conflicto hasta releerlo", async () => {
  const { store, remoto } = crearEntorno();
  const ruta = "/proyecto/A.java";
  remoto.setArchivo(ruta, "r1", "a");
  store.abrir({ ruta, texto: "a", revision: "r1" });
  store.cambiarTexto(ruta, "b");
  remoto.setConflictoEscritura("sin-snapshot");
  const conflicto = await store.guardar(ruta);
  assert.equal(conflicto.ok, false);
  assert.equal(conflicto.estado, "conflicto");
  assert.equal(store.exportar().estado, "conflicto");
  const intento = store.resolverConflicto(ruta, "a");
  assert.equal(intento.ok, false);
  assert.match(intento.motivo, /sin remoto conocido/);
  assert.equal(store.estado(ruta).texto, "b");
  assert.equal(store.estado(ruta).guardado, "a");
  assert.equal(store.exportar().estado, "conflicto");
  assert.equal(store.descartarConflicto(ruta).ok, false);
  remoto.setConflictoEscritura(null);

  const recibido = store.recibirRemoto({ ruta, revision: "r2", texto: "c" });
  assert.equal(recibido.aplicado, false);
  assert.equal(recibido.conflicto, true);
  const resuelto = store.resolverConflicto(ruta, "c");
  assert.equal(resuelto.ok, true);
  assert.equal(resuelto.estado, "limpio");
  assert.equal(store.estado(ruta).revision, "r2");
  assert.equal(store.estado(ruta).texto, "c");
  assert.equal(store.exportar().ok, true);
  const limpio = await store.guardar(ruta);
  assert.equal(limpio.ok, true);
  assert.equal(limpio.estado, "sin-cambios");
});

test("resolverConflicto explícito con texto final reabre export tras guardar", async () => {
  let secuencia = 0;
  const { store, remoto, timers } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  const base = "uno\ndos\ntres\n";
  const suyo = "uno\nSUYO\ntres\n";
  const finalTexto = "uno\nMIO y SUYO\ntres\n";
  remoto.setArchivo(ruta, "r1", base);
  store.abrir({ ruta, texto: base, revision: "r1" });
  store.cambiarTexto(ruta, "uno\nMIO\ntres\n");
  remoto.setArchivo(ruta, "r2", suyo);
  const conflicto = await store.guardar(ruta);
  assert.equal(conflicto.estado, "conflicto");
  assert.equal(store.exportar().estado, "conflicto");
  const resuelto = store.resolverConflicto(ruta, finalTexto);
  assert.equal(resuelto.ok, true);
  assert.equal(resuelto.estado, "pendiente");
  assert.equal(resuelto.sucio, true);
  assert.equal(store.estado(ruta).texto, finalTexto);
  assert.equal(store.estado(ruta).guardado, suyo);
  assert.equal(store.estado(ruta).revision, "r2");
  assert.equal(timers.pendientes(), 1);
  assert.equal(store.exportar().estado, "sucio");
  await timers.avanzar();
  assert.equal(remoto.archivos.get(ruta).texto, finalTexto);
  const exportado = store.exportar();
  assert.equal(exportado.ok, true);
  assert.equal(exportado.documentos[0].texto, finalTexto);
  assert.equal(store.estado(ruta).sucio, false);

  // Resolver eligiendo el texto remoto deja limpio y exportable de inmediato.
  store.cambiarTexto(ruta, "cambio local\n");
  remoto.setArchivo(ruta, "r2", "uno\nSUYO\ntres\n");
  // La revisión local ya no es r2: forzamos otro conflicto con revisión distinta.
  const estadoActual = store.estado(ruta).revision;
  assert.notEqual(estadoActual, "r2");
  remoto.setArchivo(ruta, "r9", "remoto definitivo\n");
  const choque = await store.guardar(ruta);
  assert.equal(choque.estado, "conflicto");
  const alRemoto = store.resolverConflicto(ruta, "remoto definitivo\n");
  assert.equal(alRemoto.ok, true);
  assert.equal(alRemoto.estado, "limpio");
  assert.equal(alRemoto.sucio, false);
  assert.equal(store.estado(ruta).revision, "r9");
  assert.equal(store.exportar().ok, true);
  assert.equal(store.resolverConflicto(ruta, "otra").ok, false);
});

test("descartar y resolver se niegan mientras hay un guardado en curso", async () => {
  let secuencia = 0;
  const { store, remoto } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const ruta = "/proyecto/A.java";
  const base = "uno\ndos\ntres\n";
  const suyo = "uno\nSUYO\ntres\n";
  remoto.setArchivo(ruta, "r1", base);
  store.abrir({ ruta, texto: base, revision: "r1" });
  store.cambiarTexto(ruta, "uno\nMIO\ntres\n");
  remoto.setArchivo(ruta, "r2", suyo);
  const conflicto = await store.guardar(ruta);
  assert.equal(conflicto.estado, "conflicto");
  assert.equal(store.exportar().estado, "conflicto");

  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeLeer(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const reintento = store.guardar(ruta);
  assert.equal(store.exportar().estado, "guardando");
  const descarte = store.descartarConflicto(ruta);
  assert.equal(descarte.ok, false);
  assert.equal(descarte.motivo, "guardado en curso");
  const resolucion = store.resolverConflicto(ruta, "texto resuelto\n");
  assert.equal(resolucion.ok, false);
  assert.equal(resolucion.motivo, "guardado en curso");
  assert.equal(store.estado(ruta).guardado, base);
  assert.equal(store.estado(ruta).revision, "r1");
  soltar();
  const finalRetry = await reintento;
  assert.equal(finalRetry.estado, "conflicto");
  assert.equal(remoto.archivos.get(ruta).texto, suyo);
  assert.equal(store.exportar().estado, "conflicto");

  // Ya sin guardado en vuelo, el descarte explícito sí se aplica.
  const descarteOk = store.descartarConflicto(ruta);
  assert.equal(descarteOk.ok, true);
  assert.equal(store.estado(ruta).revision, "r2");
  assert.equal(store.estado(ruta).texto, suyo);
  assert.equal(store.exportar().ok, true);
});

test("vaciar detecta un documento que queda en conflicto o sucio durante otro guardado", async () => {
  let secuencia = 0;
  const { store, remoto, timers } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const a = "/proyecto/A.java";
  const b = "/proyecto/B.java";
  const base = "uno\ndos\ntres\n";
  const localA = "uno\ndos\ntres\nA\n";
  const localB = "uno\nMIO\ntres\n";
  const remotoB = "uno\nSUYO\ntres\n";
  remoto.setArchivo(a, "r1", base);
  remoto.setArchivo(b, "r1", base);
  store.abrir({ ruta: a, texto: base, revision: "r1" });
  store.abrir({ ruta: b, texto: base, revision: "r1" });
  store.cambiarTexto(a, localA);
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeEscribir(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  const vaciado = store.vaciarAutoguardado();
  // Mientras A espera en la escritura, B se edita y recibe un remoto en conflicto.
  store.cambiarTexto(b, localB);
  remoto.setArchivo(b, "r9", remotoB);
  const recibido = store.recibirRemoto({ ruta: b, revision: "r9", texto: remotoB });
  assert.equal(recibido.conflicto, true);
  const escriturasAntes = remoto.escrituras.length;
  soltar();
  const resultados = await vaciado;
  assert.equal(resultados.some((r) => r.ok && r.texto === localA), true);
  const conflictoB = resultados.find((r) => r.ruta === b);
  assert.ok(conflictoB, "el vaciado debe informar el conflicto de B");
  assert.equal(conflictoB.ok, false);
  assert.equal(conflictoB.estado, "conflicto");
  assert.equal(remoto.archivos.get(a).texto, localA);
  assert.equal(remoto.archivos.get(b).texto, remotoB,
    "B no se escribe mientras siga en conflicto");
  const nuevas = remoto.escrituras.slice(escriturasAntes)
    .filter((e) => e.ruta === b && e.texto === localB);
  assert.equal(nuevas.length, 0);
  assert.equal(store.exportar().estado, "conflicto");
  assert.equal(timers.pendientes(), 0);

  // Tras resolver B explícitamente, la captura de exportación contiene los bytes correctos.
  const descartado = store.descartarConflicto(b);
  assert.equal(descartado.ok, true);
  const exportado = store.exportar();
  assert.equal(exportado.ok, true);
  assert.equal(exportado.documentos.find((d) => d.ruta === a).texto, localA);
  assert.equal(exportado.documentos.find((d) => d.ruta === b).texto, remotoB);
  assert.equal(exportado.documentos.find((d) => d.ruta === b).revision, "r9");

  // Variante de misma revisión con bytes distintos: también queda en conflicto sin escribir B.
  const c = "/proyecto/C.java";
  const d = "/proyecto/D.java";
  remoto.setArchivo(c, "r1", base);
  remoto.setArchivo(d, "r1", base);
  store.abrir({ ruta: c, texto: base, revision: "r1" });
  store.abrir({ ruta: d, texto: base, revision: "r1" });
  store.cambiarTexto(c, localA);
  let soltar2;
  const bloqueo2 = new Promise((r) => { soltar2 = r; });
  let primera2 = true;
  remoto.setAntesDeEscribir(async () => {
    if (primera2) { primera2 = false; await bloqueo2; }
  });
  const vaciado2 = store.vaciarAutoguardado();
  store.cambiarTexto(d, localB);
  remoto.setArchivo(d, "r1", remotoB);
  const mismaRev = store.recibirRemoto({ ruta: d, revision: "r1", texto: remotoB });
  assert.equal(mismaRev.conflicto, true);
  const escriturasD = remoto.escrituras.filter((e) => e.ruta === d).length;
  soltar2();
  const resultados2 = await vaciado2;
  const conflictoD = resultados2.find((r) => r.ruta === d);
  assert.equal(conflictoD?.ok, false);
  assert.equal(conflictoD?.estado, "conflicto");
  assert.equal(remoto.escrituras.filter((e) => e.ruta === d).length, escriturasD);
  assert.equal(remoto.archivos.get(d).texto, remotoB);
  assert.equal(store.exportar().estado, "conflicto");
  const textoResuelto = "uno\nSUYO y MIO\ntres\n";
  const resueltoD = store.resolverConflicto(d, textoResuelto);
  assert.equal(resueltoD.ok, true);
  assert.equal(resueltoD.estado, "pendiente");
  await timers.avanzar();
  assert.equal(remoto.archivos.get(d).texto, textoResuelto);
  const export2 = store.exportar();
  assert.equal(export2.ok, true);
  assert.equal(export2.documentos.find((x) => x.ruta === c).texto, localA);
  assert.equal(export2.documentos.find((x) => x.ruta === d).texto, textoResuelto);
});

test("vaciar informa todos los conflictos pendientes y no los deja fuera", async () => {
  let secuencia = 0;
  const { store, remoto } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const a = "/proyecto/A.java";
  const b = "/proyecto/B.java";
  const base = "uno\ndos\ntres\n";
  const suyoA = "uno\nSUYO-A\ntres\n";
  const suyoB = "uno\nSUYO-B\ntres\n";
  remoto.setArchivo(a, "r1", base);
  remoto.setArchivo(b, "r1", base);
  store.abrir({ ruta: a, texto: base, revision: "r1" });
  store.abrir({ ruta: b, texto: base, revision: "r1" });
  store.cambiarTexto(a, "uno\nMIO-A\ntres\n");
  store.cambiarTexto(b, "uno\nMIO-B\ntres\n");
  remoto.setArchivo(a, "r2", suyoA);
  remoto.setArchivo(b, "r3", suyoB);
  assert.equal((await store.guardar(a)).estado, "conflicto");
  assert.equal((await store.guardar(b)).estado, "conflicto");
  const escriturasAntes = remoto.escrituras.length;
  const resultados = await store.vaciarAutoguardado();
  assert.deepEqual(resultados.map((r) => [r.ok, r.estado, r.ruta]),
    [[false, "conflicto", a], [false, "conflicto", b]]);
  assert.equal(remoto.escrituras.length, escriturasAntes);
  const exportado = store.exportar();
  assert.equal(exportado.ok, false);
  assert.deepEqual(exportado.rutas, [a, b]);
});

test("vaciar informa conflictos pendientes aunque otro guardado termine en error", async () => {
  let secuencia = 0;
  const { store, remoto } = crearEntorno({ generarRevision: () => "g" + (++secuencia) });
  const a = "/proyecto/A.java";
  const b = "/proyecto/B.java";
  const base = "uno\ndos\ntres\n";
  remoto.setArchivo(a, "r1", base);
  remoto.setArchivo(b, "r1", base);
  store.abrir({ ruta: a, texto: base, revision: "r1" });
  store.abrir({ ruta: b, texto: base, revision: "r1" });
  store.cambiarTexto(a, "uno\nMIO-A\ntres\n");
  store.cambiarTexto(b, "uno\nMIO-B\ntres\n");
  let soltar;
  const bloqueo = new Promise((r) => { soltar = r; });
  let primera = true;
  remoto.setAntesDeEscribir(async () => {
    if (primera) { primera = false; await bloqueo; }
  });
  remoto.setErrorEscritura("cuota");
  const vaciado = store.vaciarAutoguardado();
  // Mientras A espera en la escritura, B entra en conflicto.
  remoto.setArchivo(b, "r9", "uno\nSUYO\ntres\n");
  const recibido = store.recibirRemoto({
    ruta: b, revision: "r9", texto: "uno\nSUYO\ntres\n",
  });
  assert.equal(recibido.conflicto, true);
  soltar();
  const resultados = await vaciado;
  const errorA = resultados.find((r) => r.ruta === a);
  assert.equal(errorA?.ok, false);
  assert.equal(errorA?.estado, "error");
  assert.match(errorA?.motivo || "", /cuota/);
  const conflictoB = resultados.find((r) => r.ruta === b);
  assert.equal(conflictoB?.ok, false);
  assert.equal(conflictoB?.estado, "conflicto");
  assert.equal(resultados.filter((r) => r.ruta === a).length, 1,
    "el error de A no se duplica como pendiente");
  assert.equal(resultados.filter((r) => r.ruta === b).length, 1);
  assert.equal(remoto.escrituras.length, 1, "no sigue escribiendo tras el error");
  assert.equal(remoto.archivos.get(b).texto, "uno\nSUYO\ntres\n");
  assert.equal(store.exportar().estado, "conflicto");
});

test("vaciar acota escrituras bajo edición continua y no monopoliza otros documentos", async () => {
  let secuencia = 0;
  const { store, remoto, timers } = crearEntorno({
    generarRevision: () => "g" + (++secuencia),
  });
  const a = "/proyecto/A.java";
  const b = "/proyecto/B.java";
  remoto.setArchivo(a, "r1", "a0");
  remoto.setArchivo(b, "r1", "b0");
  store.abrir({ ruta: a, texto: "a0", revision: "r1" });
  store.abrir({ ruta: b, texto: "b0", revision: "r1" });
  store.cambiarTexto(a, "a1");
  store.cambiarTexto(b, "b1");
  let ediciones = 0;
  remoto.setAntesDeEscribir((ruta) => {
    if (ruta === a) {
      ediciones += 1;
      store.cambiarTexto(a, "a-edit-" + ediciones);
    }
  });
  const resultados = await store.vaciarAutoguardado();
  assert.equal(remoto.escrituras.filter((e) => e.ruta === a).length,
    MAX_INTENTOS_VACIADO_POR_DOCUMENTO, "A se escribe como máximo la cota");
  assert.equal(remoto.escrituras.filter((e) => e.ruta === b).length, 1,
    "B se guarda aunque A siga recibiendo ediciones");
  assert.equal(remoto.archivos.get(b).texto, "b1");
  assert.equal(store.estado(b).sucio, false);
  assert.equal(store.estado(a).sucio, true);
  const pendienteA = resultados.find((r) => r.estado === "pendiente" && r.ruta === a);
  assert.equal(pendienteA?.ok, false);
  assert.match(pendienteA?.motivo || "", /pendientes/);
  assert.equal(resultados.some((r) => r.ok && r.ruta === b && r.texto === "b1"), true);
  assert.equal(resultados.filter((r) => r.ruta === a && r.estado === "pendiente").length, 1);
  const exportado = store.exportar();
  assert.equal(exportado.ok, false);
  assert.equal(exportado.estado, "sucio");
  assert.equal(timers.pendientes(), 1,
    "el autosave del documento que quedó pendiente no se cancela al salir por la cota");

  // La cota es por llamada: sin más ediciones, un segundo vaciado termina el pendiente.
  remoto.setAntesDeEscribir(null);
  const restos = await store.vaciarAutoguardado();
  assert.equal(restos.length, 1);
  assert.equal(restos[0].ok, true);
  assert.equal(restos[0].ruta, a);
  assert.equal(store.estado(a).sucio, false);
  assert.equal(remoto.archivos.get(a).texto, "a-edit-2");
  assert.equal(store.exportar().ok, true);
  assert.equal(timers.pendientes(), 0);
});

test("validaciones, instantánea de opciones y nombres namespaced de canal/bloqueo", () => {
  const { store } = crearEntorno({ proyectoId: "proyecto:A" });
  assert.throws(() => store.abrir({ ruta: "relativa", texto: "x", revision: "r1" }), TypeError);
  assert.throws(() => store.abrir({ ruta: "/a/../b", texto: "x", revision: "r1" }), TypeError);
  assert.throws(() => store.abrir({ ruta: "/a//b", texto: "x", revision: "r1" }), TypeError);
  assert.throws(() => store.abrir({ ruta: "/", texto: "x", revision: "r1" }), TypeError);
  assert.throws(() => store.abrir({ ruta: "/a\nb", texto: "x", revision: "r1" }), TypeError);
  assert.throws(() => store.abrir({ ruta: "/a\tb", texto: "x", revision: "r1" }), TypeError);
  assert.throws(() => store.abrir({ ruta: "/a\u0001b", texto: "x", revision: "r1" }), TypeError);
  assert.throws(() => store.abrir({ ruta: "/a", texto: 1, revision: "r1" }), TypeError);
  assert.throws(() => store.abrir({ ruta: "/a", texto: "x", revision: "" }), TypeError);
  assert.throws(() => store.abrir({ ruta: "/a", texto: "x", revision: "r1", tipo: "binario" }),
    TypeError);
  assert.equal(store.abrir({ ruta: "/a/B.java", texto: "x", revision: "r1" }).ruta, "/a/B.java");

  assert.equal(ESTADOS_AUTOGUARDADO.includes(store.estadoAutoguardado().estado), true);
  assert.throws(() => crearAlmacenDocumentos({ proyectoId: "", leerRemoto() {}, escribir() {} }),
    TypeError);
  assert.throws(() => crearAlmacenDocumentos({
    proyectoId: "p", leerRemoto() {}, escribir() {}, extra: 1,
  }), /Opción desconocida/);
  assert.throws(() => crearAlmacenDocumentos({ proyectoId: "p", escribir() {} }),
    /leerRemoto debe ser una función/);
  assert.throws(() => crearAlmacenDocumentos({
    proyectoId: "p", leerRemoto() {}, escribir() {}, debounceMs: -1,
  }), /debounceMs/);

  const canalA = nombreCanalProyecto("proyecto:A");
  const canalB = nombreCanalProyecto("proyecto:B");
  assert.notEqual(canalA, canalB);
  assert.equal(canalA, "apkc-studio:documentos:proyecto%3AA");
  assert.notEqual(nombreBloqueoProyecto("A"), nombreBloqueoProyecto("B"));
  const bloqueoA = nombreBloqueoDocumento("A", "/proyecto/Main.java");
  const bloqueoB = nombreBloqueoDocumento("A", "/proyecto/Otro.java");
  assert.notEqual(bloqueoA, bloqueoB);
  assert.notEqual(bloqueoA, nombreBloqueoDocumento("B", "/proyecto/Main.java"));
  assert.equal(nombreBloqueoDocumento("A", "/proyecto/Main.java"),
    "apkc-studio:proyecto:A:documento:%2Fproyecto%2FMain.java");
  assert.throws(() => nombreCanalProyecto(""), TypeError);
  assert.throws(() => nombreBloqueoDocumento("A", "sin-barra"), TypeError);
});

test("lote de borradores: no publica cambios parciales ni agenda guardados",async ()=>{
  const tiempos=crearTemporizadores(), remoto=crearRemoto();
  const docs=crearAlmacenDocumentos({
    proyectoId:"prueba-lote", leerRemoto:remoto.leerRemoto, escribir:remoto.escribir,
    programar:tiempos.programar,cancelar:tiempos.cancelar,
  });
  const a={ruta:"/a.txt",revision:"r1",antes:"a",despues:"A"};
  const b={ruta:"/b.txt",revision:"r2",antes:"b",despues:"B"};
  docs.abrir({ruta:a.ruta,revision:a.revision,texto:a.antes});
  docs.abrir({ruta:b.ruta,revision:"distinta",texto:b.antes,activar:false});
  assert.equal(docs.aplicarLoteBorradores([a,b]),null);
  assert.equal(docs.estado(a.ruta).texto,"a");
  assert.equal(docs.estado(a.ruta).puedeDeshacer,false);
  assert.equal(docs.aplicarLoteBorradores([a,a]),null);
  docs.cerrar(b.ruta);
  const lote=docs.aplicarLoteBorradores([a,b]);
  assert.equal(lote.archivos,2);
  assert.equal(tiempos.pendientes(),0);
  assert.equal(docs.estado(b.ruta).texto,"B");
  assert.equal(docs.activa(),a.ruta);
  assert.equal(docs.deshacerLoteBorradores(lote),true);
  assert.equal(docs.estado(a.ruta).texto,"a");
  assert.equal(docs.estado(b.ruta).texto,"b");
  assert.equal(docs.deshacerLoteBorradores(lote),false);
  const siguiente=docs.aplicarLoteBorradores([a,b]);
  docs.cambiarTexto(b.ruta,"edición siguiente");
  assert.equal(docs.puedeDeshacerLote(siguiente),false);
  assert.equal(docs.deshacerLoteBorradores(siguiente),false);
  assert.equal(docs.estado(a.ruta).texto,"A");
  assert.equal(docs.estado(b.ruta).texto,"edición siguiente");
  assert.deepEqual(remoto.escrituras,[]);
});

test("historial de documento conserva dirección de selección, scroll y selección previa explícita", () => {
  const {store}=crearEntorno();
  const ruta="/proyecto/Seleccion.java";
  store.abrir({ruta,texto:"abcdef\n",revision:"r1"});
  store.moverCursor(ruta,{seleccion:[1,4],direccion:"backward",scroll:[2,3]});
  assert.equal(store.estado(ruta).direccion,"backward");
  store.cambiarTexto(ruta,"aXYZef\n",{
    seleccion:[2,5],direccion:"forward",scroll:[4,5],
    antes:{seleccion:[1,4],direccion:"backward",scroll:[2,3]}
  });
  assert.equal(store.estado(ruta).direccion,"forward");
  assert.equal(store.deshacer(ruta).cambiado,true);
  assert.deepEqual(store.estado(ruta).seleccion,[1,4]);
  assert.equal(store.estado(ruta).direccion,"backward");
  assert.deepEqual(store.estado(ruta).scroll,[2,3]);
  assert.equal(store.rehacer(ruta).cambiado,true);
  assert.deepEqual(store.estado(ruta).seleccion,[2,5]);
  assert.equal(store.estado(ruta).direccion,"forward");
  assert.deepEqual(store.estado(ruta).scroll,[4,5]);
  const previo=store.estado(ruta);
  assert.throws(()=>store.moverCursor(ruta,{seleccion:[0,1],direccion:"invalid"}),TypeError);
  assert.deepEqual(store.estado(ruta),previo);
  assert.throws(()=>store.cambiarTexto(ruta,"other",{direccion:"invalid"}),TypeError);
  assert.deepEqual(store.estado(ruta),previo);
  store.cambiarTexto(ruta,"",{seleccion:[0,0],direccion:"backward"});
  assert.equal(store.estado(ruta).direccion,"none");
  store.deshacer(ruta);assert.equal(store.estado(ruta).direccion,"forward");
});
