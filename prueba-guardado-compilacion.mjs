import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { guardarDocumentosParaCompilar } from "./guardado-compilacion.mjs";

function crearAdaptador(opciones = {}) {
  const llamadas = {
    guardarActivo: 0, bloqueos: 0, escrituras: [], revisiones: [], publicados: [],
    notas: [], manifiestosInvalidos: [], despues: 0, manifiestosConsultados: [], revisionesLeidas: 0,
  };
  let enBloqueo = false;
  let activa = opciones.activa ?? null;
  const control = { setActiva: (ruta) => { activa = ruta; }, getActiva: () => activa };
  const adaptador = {
    documentos: opciones.documentos || [],
    esActivo: opciones.esActivo ?? ((ruta) => ruta === activa),
    estadoSucio: opciones.estadoSucio ?? false,
    hayDocumentoActivo: opciones.hayDocumentoActivo ?? (() => false),
    guardarActivo: async () => {
      llamadas.guardarActivo += 1;
      if (typeof opciones.alGuardarActivo === "function") return opciones.alGuardarActivo(control);
      return opciones.guardarActivo ?? true;
    },
    rutaDeManifiesto: (ruta) => {
      llamadas.manifiestosConsultados.push(ruta);
      return /(^|\/)AndroidManifest\.xml$/.test(ruta);
    },
    pareceManifiesto: opciones.pareceManifiesto ?? (() => true),
    avisarManifiestoInvalido: (ruta) => llamadas.manifiestosInvalidos.push(ruta),
    nuevaRevision: () => { llamadas.revisionesLeidas += 1; return opciones.revision ?? "rev-1"; },
    conBloqueo: async (fn) => {
      llamadas.bloqueos += 1;
      enBloqueo = true;
      try { return await fn(); } finally { enBloqueo = false; }
    },
    escribir: async (ruta, bytes) => {
      llamadas.escrituras.push({
        ruta, bytes: Array.from(bytes), texto: new TextDecoder().decode(bytes), enBloqueo,
      });
      if (opciones.escribirError) throw opciones.escribirError;
      return opciones.escritura ?? { tipo: "ok" };
    },
    guardarRevision: (ruta, revision) => {
      llamadas.revisiones.push({ ruta, revision });
      if (opciones.errorRevision) throw opciones.errorRevision;
    },
    publicar: (mensaje) => llamadas.publicados.push(mensaje),
    nota: (texto) => llamadas.notas.push(texto),
    relativa: (ruta) => String(ruta).replace(/^\/proyecto\//, ""),
    despuesDeGuardar: () => { llamadas.despues += 1; },
    ...(opciones.revisionActual ? { revisionActual: opciones.revisionActual } : {}),
    ...(opciones.marcarConflictoRevision
      ? { marcarConflictoRevision: opciones.marcarConflictoRevision } : {}),
  };
  return { adaptador, llamadas, control, hayBloqueoActivo: () => enBloqueo };
}

test("sin documentos sucios devuelve 0 sin efecto y solo guarda el buffer sin pestaña", async () => {
  const docs = [
    { ruta: "/proyecto/a.txt", sucio: false },
    { ruta: "/proyecto/b.txt", sucio: true, soloLectura: true, texto: "no tocar" },
  ];
  const { adaptador, llamadas } = crearAdaptador({ documentos: docs });
  assert.equal(await guardarDocumentosParaCompilar(adaptador), 0);
  assert.equal(llamadas.guardarActivo, 0);
  assert.equal(llamadas.bloqueos, 0);
  assert.equal(llamadas.despues, 0);

  const conActivo = crearAdaptador({ documentos: docs, estadoSucio: true, hayDocumentoActivo: () => true });
  assert.equal(await guardarDocumentosParaCompilar(conActivo.adaptador), 0);
  assert.equal(conActivo.llamadas.guardarActivo, 0);

  const bufferOk = crearAdaptador({ documentos: [], estadoSucio: true, hayDocumentoActivo: () => false,
    guardarActivo: true });
  assert.equal(await guardarDocumentosParaCompilar(bufferOk.adaptador), 1);
  assert.equal(bufferOk.llamadas.guardarActivo, 1);

  const bufferFallo = crearAdaptador({ documentos: [], estadoSucio: true, hayDocumentoActivo: () => false,
    guardarActivo: false });
  assert.equal(await guardarDocumentosParaCompilar(bufferFallo.adaptador), -1);
  assert.equal(bufferFallo.llamadas.guardarActivo, 1);
});

test("guarda el activo por su entrada única y el inactivo bajo bloqueo con revisión y aviso", async () => {
  const activo = { ruta: "/proyecto/activo.txt", sucio: true, texto: null, base: "viejo", revision: "r0" };
  const inactivo = { ruta: "/proyecto/res/layout/main.xml", sucio: true, texto: "hola ñ 😀",
    base: "viejo", revision: "r0" };
  const { adaptador, llamadas } = crearAdaptador({
    documentos: [activo, inactivo], activa: activo.ruta, guardarActivo: true, revision: "rev-nueva",
  });
  assert.equal(await guardarDocumentosParaCompilar(adaptador), 2);
  assert.equal(llamadas.guardarActivo, 1);
  assert.equal(llamadas.bloqueos, 1);
  assert.equal(llamadas.escrituras.length, 1);
  assert.equal(llamadas.escrituras[0].ruta, inactivo.ruta);
  assert.equal(llamadas.escrituras[0].texto, "hola ñ 😀");
  assert.deepEqual(llamadas.escrituras[0].bytes, Array.from(new TextEncoder().encode("hola ñ 😀")));
  assert.equal(llamadas.escrituras[0].enBloqueo, true);
  assert.deepEqual(llamadas.revisiones, [{ ruta: inactivo.ruta, revision: "rev-nueva" }]);
  assert.deepEqual(llamadas.publicados, [{ tipo: "guardado", ruta: inactivo.ruta, revision: "rev-nueva" }]);
  assert.equal(inactivo.revision, "rev-nueva");
  assert.equal(inactivo.base, "hola ñ 😀");
  assert.equal(inactivo.sucio, false);
  assert.equal(inactivo.texto, null);
  assert.equal(activo.sucio, true, "el módulo no simula el guardado interno del activo");
  assert.equal(activo.revision, "r0");
  assert.deepEqual(llamadas.manifiestosConsultados, [inactivo.ruta]);
  assert.equal(llamadas.despues, 1);
  assert.deepEqual(llamadas.notas, []);
});

test("si el documento activo no se guarda devuelve -1 sin continuar", async () => {
  const activo = { ruta: "/proyecto/a.txt", sucio: true, texto: "x" };
  const inactivo = { ruta: "/proyecto/b.txt", sucio: true, texto: "y" };
  const { adaptador, llamadas } = crearAdaptador({
    documentos: [activo, inactivo], activa: activo.ruta, guardarActivo: false,
  });
  assert.equal(await guardarDocumentosParaCompilar(adaptador), -1);
  assert.equal(llamadas.guardarActivo, 1);
  assert.equal(llamadas.escrituras.length, 0);
  assert.equal(llamadas.bloqueos, 0);
  assert.equal(inactivo.sucio, true);
  assert.equal(llamadas.despues, 0);
});

test("la pestaña activa se relee en cada vuelta si cambia durante guardarActivo", async () => {
  const a = { ruta: "/proyecto/a.txt", sucio: true, texto: null };
  const b = { ruta: "/proyecto/b.txt", sucio: true, texto: "viejo", base: "base", revision: "r0" };
  let primera = true;
  const { adaptador, llamadas } = crearAdaptador({
    documentos: [a, b], activa: a.ruta,
    alGuardarActivo: (control) => {
      if (primera) { primera = false; control.setActiva(b.ruta); }
      return true;
    },
  });
  assert.equal(await guardarDocumentosParaCompilar(adaptador), 2);
  assert.equal(llamadas.guardarActivo, 2, "b pasa a ser activo y se guarda por la entrada única");
  assert.equal(llamadas.escrituras.length, 0);
  assert.equal(llamadas.bloqueos, 0);
  assert.equal(llamadas.publicados.length, 0);
  assert.equal(b.sucio, true);
  assert.equal(b.texto, "viejo");
});

test("los inactivos se guardan en el orden de la lista y el texto vacío es válido", async () => {
  const primero = { ruta: "/proyecto/b.txt", sucio: true, texto: "B" };
  const segundo = { ruta: "/proyecto/a.txt", sucio: true, texto: "" };
  const { adaptador, llamadas } = crearAdaptador({ documentos: [primero, segundo] });
  assert.equal(await guardarDocumentosParaCompilar(adaptador), 2);
  assert.deepEqual(llamadas.escrituras.map((e) => e.texto), ["B", ""]);
  assert.deepEqual(llamadas.publicados.map((m) => m.ruta), [primero.ruta, segundo.ruta]);
  assert.equal(segundo.base, "");
  assert.equal(segundo.sucio, false);
  assert.equal(segundo.texto, null);
});

test("un documento inactivo sin texto no se guarda como vacío", async () => {
  for (const texto of [null, undefined]) {
    const doc = { ruta: "/proyecto/sub/otro.xml", sucio: true, texto, base: "v", revision: "r0" };
    const { adaptador, llamadas } = crearAdaptador({ documentos: [doc] });
    assert.equal(await guardarDocumentosParaCompilar(adaptador), -1);
    assert.deepEqual(llamadas.notas,
      ["no se pudo guardar sub/otro.xml antes de compilar: el editor no tiene su texto"]);
    assert.equal(llamadas.escrituras.length, 0);
    assert.equal(llamadas.revisionesLeidas, 0);
    assert.equal(doc.sucio, true);
    assert.equal(doc.texto, texto);
    assert.equal(llamadas.despues, 0);
  }
});

test("el veto de manifiesto se aplica antes de escribir", async () => {
  const doc = { ruta: "/proyecto/AndroidManifest.xml", sucio: true, texto: "<layout/>" };
  const { adaptador, llamadas } = crearAdaptador({ documentos: [doc], pareceManifiesto: () => false });
  assert.equal(await guardarDocumentosParaCompilar(adaptador), -1);
  assert.deepEqual(llamadas.manifiestosInvalidos, [doc.ruta]);
  assert.equal(llamadas.escrituras.length, 0);
  assert.equal(llamadas.revisionesLeidas, 0);
  assert.equal(doc.sucio, true);
  assert.equal(llamadas.despues, 0);
});

test("error de escritura o excepción avisan, conservan el documento y no publican", async () => {
  for (const [opciones, motivo] of [
    [{ escritura: { tipo: "error", error: "cuota llena" } }, "cuota llena"],
    [{ escribirError: new Error("sin permisos") }, "sin permisos"],
  ]) {
    const doc = { ruta: "/proyecto/sub/otro.xml", sucio: true, texto: "contenido", base: "base", revision: "r0" };
    const { adaptador, llamadas } = crearAdaptador({ documentos: [doc], ...opciones });
    assert.equal(await guardarDocumentosParaCompilar(adaptador), -1);
    assert.deepEqual(llamadas.notas,
      ["no se pudo guardar sub/otro.xml antes de compilar: " + motivo]);
    assert.equal(llamadas.revisiones.length, 0);
    assert.equal(llamadas.publicados.length, 0);
    assert.equal(doc.revision, "r0");
    assert.equal(doc.base, "base");
    assert.equal(doc.sucio, true);
    assert.equal(doc.texto, "contenido");
    assert.equal(llamadas.despues, 0);
  }
});

test("un fallo al guardar la revisión no tumba la escritura ya confirmada", async () => {
  const doc = { ruta: "/proyecto/a.txt", sucio: true, texto: "ok" };
  const { adaptador, llamadas } = crearAdaptador({
    documentos: [doc], errorRevision: new Error("localStorage lleno"), revision: "rev-9",
  });
  assert.equal(await guardarDocumentosParaCompilar(adaptador), 1);
  assert.equal(doc.revision, "rev-9");
  assert.equal(doc.sucio, false);
  assert.deepEqual(llamadas.notas, []);
  assert.equal(llamadas.publicados.length, 1);
  assert.equal(llamadas.despues, 1);
});

test("un documento en conflicto bloquea el guardado previo aunque esté inactivo o limpio", async () => {
  for (const [situacion, activa, sucio] of [
    ["inactivo sucio", null, true],
    ["activo sucio", "/proyecto/AndroidManifest.xml", true],
    ["inactivo limpio", null, false],
  ]) {
    const conflicto = { base: "base", suyo: "remoto", nuestro: "local", revision: "r2" };
    const enConflicto = {
      ruta: "/proyecto/AndroidManifest.xml", sucio, texto: "local", base: "base",
      revision: "r1", conflicto,
    };
    const otro = {
      ruta: "/proyecto/res/a.txt", sucio: true, texto: "otro", base: "base", revision: "r1",
    };
    const { adaptador, llamadas } = crearAdaptador({
      documentos: [enConflicto, otro], activa, guardarActivo: true,
      revisionActual: () => "r1",
    });
    assert.equal(await guardarDocumentosParaCompilar(adaptador), -1, situacion);
    assert.equal(llamadas.guardarActivo, 0, situacion + ": no llama a guardarActivo");
    assert.equal(llamadas.bloqueos, 0, situacion + ": no toma candado ni escribe");
    assert.equal(llamadas.escrituras.length, 0, situacion);
    assert.equal(llamadas.revisiones.length, 0, situacion);
    assert.equal(llamadas.publicados.length, 0, situacion);
    assert.equal(llamadas.despues, 0, situacion);
    assert.equal(llamadas.notas.length, 1, situacion);
    assert.match(llamadas.notas[0], /conflicto sin resolver/);
    assert.match(llamadas.notas[0], /AndroidManifest\.xml/);
    assert.equal(enConflicto.conflicto, conflicto, situacion + ": conserva el conflicto");
    assert.equal(enConflicto.texto, "local", situacion + ": conserva el borrador local");
    assert.equal(enConflicto.sucio, sucio, situacion);
    assert.equal(otro.sucio, true, situacion + ": otro sucio no se toca");
    assert.equal(otro.texto, "otro", situacion);
  }
});

test("revalidación bajo el candado detecta revisión remota cambiada, marca conflicto y no escribe", async () => {
  const doc = {
    ruta: "/proyecto/b.txt", sucio: true, texto: "local", base: "base", revision: "r1",
  };
  const marcados = [];
  const { adaptador, llamadas, hayBloqueoActivo } = crearAdaptador({
    documentos: [doc],
    revisionActual: () => "r2",
    marcarConflictoRevision: async (objetivo, revisionRemota) => {
      marcados.push({ doc: objetivo, revisionRemota, enBloqueo: hayBloqueoActivo() });
      objetivo.conflicto = { base: objetivo.base, suyo: "remoto", nuestro: objetivo.texto,
        revision: revisionRemota };
      return true;
    },
  });
  assert.equal(await guardarDocumentosParaCompilar(adaptador), -1);
  assert.equal(llamadas.bloqueos, 1);
  assert.equal(llamadas.escrituras.length, 0, "no pisa el remoto");
  assert.equal(llamadas.revisiones.length, 0);
  assert.equal(llamadas.publicados.length, 0);
  assert.equal(llamadas.despues, 0);
  assert.equal(marcados.length, 1);
  assert.equal(marcados[0].doc, doc);
  assert.equal(marcados[0].revisionRemota, "r2");
  assert.equal(marcados[0].enBloqueo, true, "se marca bajo el mismo candado");
  assert.match(doc.conflicto.suyo, /remoto/);
  assert.equal(doc.conflicto.nuestro, "local");
  assert.equal(doc.sucio, true);
  assert.equal(doc.texto, "local");
  assert.equal(doc.base, "base");
  assert.equal(doc.revision, "r1");
  assert.equal(llamadas.notas.length, 1);
  assert.match(llamadas.notas[0], /revisión remota cambió antes de escribir/);
});

test("revalidación con la misma revisión permite guardar normalmente", async () => {
  const doc = { ruta: "/proyecto/b.txt", sucio: true, texto: "local", base: "base", revision: "r1" };
  const { adaptador, llamadas } = crearAdaptador({
    documentos: [doc], revision: "r2", revisionActual: () => "r1",
  });
  assert.equal(await guardarDocumentosParaCompilar(adaptador), 1);
  assert.equal(llamadas.escrituras.length, 1);
  assert.equal(llamadas.escrituras[0].texto, "local");
  assert.equal(doc.revision, "r2");
  assert.equal(doc.sucio, false);
  assert.equal(doc.conflicto, undefined);
});

test("pestana delega el guardado y el módulo está en shell, npm y CI", () => {
  const pestana = readFileSync(new URL("./pestana.js", import.meta.url), "utf8");
  assert.match(pestana, /import \{ guardarDocumentosParaCompilar \} from "\.\/guardado-compilacion\.mjs"/);
  assert.match(pestana, /return await guardarDocumentosParaCompilar\(\{/);
  assert.match(pestana, /esActivo: \(ruta\) => DOCUMENTOS\.activa === ruta,/);
  assert.match(pestana, /guardarActivo: guardar,/);
  const sw = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
  const servidor = readFileSync(new URL("./servidor.js", import.meta.url), "utf8");
  assert.match(sw, /"\.\/guardado-compilacion\.mjs"/);
  assert.match(servidor, /"\.\/guardado-compilacion\.mjs"/);
  assert.match(servidor, /"guardado-compilacion\.mjs"/);
  const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
  assert.match(pkg.scripts.test, /node --test prueba-guardado-compilacion\.mjs/);
  const workflow = readFileSync(new URL("./.github/workflows/test.yml", import.meta.url), "utf8");
  assert.match(workflow, /node --test prueba-guardado-compilacion\.mjs/);
});
