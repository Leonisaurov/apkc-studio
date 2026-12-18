// Prueba de la fachada de editor en Chromium real con dos pestañas (OPFS, Web Locks y
// BroadcastChannel nativos). No cubre el cableado de la página (`pestana.js`): eso queda para
// A3.3-c2/c3. Uso: CHROME=/ruta/chromium node prueba-documentos-editor.js /ruta/studio
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { resolve } = require("node:path");

const origen = process.argv[2] || __dirname;
const modulos = new Set([
  "documentos-editor.mjs", "documentos-adaptador.mjs", "documentos-proyecto.mjs",
  "historial.js", "fusion.js",
]);

const html = `<!doctype html><meta charset="utf-8"><script type="module">
import { crearDocumentosEditor } from "/documentos-editor.mjs";
import { nombreBloqueoDocumento } from "/documentos-proyecto.mjs";
const ruta = "/proyecto/nota.txt";
const proyectoId = "fixture-editor-nativo";
if (!navigator.locks || !globalThis.BroadcastChannel) throw new Error("Faltan APIs nativas de coordinación");
const raiz = await navigator.storage.getDirectory();
const nombreArchivo = "proyecto__nota.txt";
const nombreRevision = "proyecto__nota.txt.rev";
const leerBytes = async (nombre) => {
  try {
    const handle = await raiz.getFileHandle(nombre);
    return new Uint8Array(await (await handle.getFile()).arrayBuffer());
  } catch (error) {
    if (error.name === "NotFoundError") return null;
    throw error;
  }
};
const escribirBytes = async (nombre, bytes) => {
  const handle = await raiz.getFileHandle(nombre, { create: true });
  const destino = await handle.createWritable();
  await destino.write(bytes);
  await destino.close();
};
const fs = {
  refrescar: async (r) => ({ tipo: "refrescado", ruta: r }),
  leer: async () => ({ tipo: "contenido", bytes: await leerBytes(nombreArchivo) }),
  escribir: async (_r, bytes) => {
    await escribirBytes(nombreArchivo, bytes);
    return { tipo: "montado" };
  },
};
const decodificadorExacto = new TextDecoder("utf-8", { ignoreBOM: true });
const revisiones = {
  leer: async () => {
    const bytes = await leerBytes(nombreRevision);
    return bytes ? decodificadorExacto.decode(bytes) : null;
  },
  guardar: async (_r, revision) => {
    await escribirBytes(nombreRevision, new TextEncoder().encode(revision));
  },
};
const cambios = [];
const errores = [];
const editor = crearDocumentosEditor({
  proyectoId,
  ventanaId: "ventana-" + Math.random().toString(36).slice(2),
  fs,
  revisiones,
  debounceMs: 60000,
  alCambiar: (foto, evento) => cambios.push({
    motivo: evento.motivo, conflictos: foto.conflictos,
    auto: foto.autoguardado.estado, pendientes: foto.pestanas.length,
  }),
  alError: (e) => errores.push(String((e && e.message) || e)),
});
Object.assign(window, {
  editor, ruta, cambios, errores,
  nombreBloqueo: () => nombreBloqueoDocumento(proyectoId, ruta),
  inicializar: async () => {
    await escribirBytes(nombreArchivo, new TextEncoder().encode("\\uFEFFclass A {}\\n"));
  },
  abrir: async () => editor.abrirRuta(ruta),
  texto: () => editor.estado(ruta)?.texto,
  auto: () => editor.estadoAutoguardado(ruta),
  editar: (t) => editor.cambiarTexto(ruta, t),
  guardar: () => editor.guardar(ruta),
  puerta: () => editor.puerta(),
  exportar: () => editor.exportar(),
  conflicto: () => editor.conflicto(ruta),
  resolver: (texto, revision) => editor.resolverConflicto(ruta, texto, revision),
  bytes: async () => { const actual = await leerBytes(nombreArchivo); return actual ? Array.from(actual) : null; },
  textoLegacy: async () => new TextDecoder().decode(await leerBytes(nombreArchivo)),
});
</script>`;

const servidor = createServer((req, res) => {
  const archivo = req.url?.slice(1);
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(html);
  }
  if (!modulos.has(archivo)) return res.writeHead(404).end();
  res.setHeader("Content-Type", "text/javascript; charset=utf-8");
  res.end(readFileSync(resolve(origen, archivo)));
});

async function esperarHasta(predicado, mensaje, timeoutMs = 8000) {
  const limite = Date.now() + timeoutMs;
  for (;;) {
    if (await predicado()) return;
    if (Date.now() > limite) throw new Error("no se cumplió a tiempo: " + mensaje);
    await new Promise((resuelve) => setTimeout(resuelve, 20));
  }
}

(async () => {
  await new Promise((resuelve) => servidor.listen(0, "127.0.0.1", resuelve));
  const url = "http://127.0.0.1:" + servidor.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
    const contexto = await browser.newContext();
    const a = await contexto.newPage();
    const b = await contexto.newPage();
    const erroresPagina = [];
    for (const pagina of [a, b]) {
      pagina.on("pageerror", (error) => erroresPagina.push(error.message));
      pagina.setDefaultTimeout(8000);
      await pagina.goto(url);
      await pagina.waitForFunction(() => !!window.editor);
    }
    await a.bringToFront();
    await a.evaluate(() => inicializar());
    const abiertoA = await a.evaluate(() => abrir());
    const abiertoB = await b.evaluate(() => abrir());
    assert.equal(abiertoA.texto, "\uFEFFclass A {}\n");
    assert.equal(abiertoB.texto, "\uFEFFclass A {}\n");
    assert.equal(await a.evaluate(() => textoLegacy()), "class A {}\n",
      "el decodificador legacy sin ignoreBOM pierde el BOM");
    assert.deepEqual((await a.evaluate(() => bytes())).slice(0, 3), [0xEF, 0xBB, 0xBF]);

    // A edita y guarda; B recibe el aviso por BroadcastChannel nativo y conserva el BOM.
    const TA1 = "\uFEFFclass A { int n; }\n";
    await a.evaluate((texto) => editar(texto), TA1);
    assert.equal((await a.evaluate(() => guardar())).ok, true);
    await b.waitForFunction((esperado) => texto() === esperado, TA1);
    assert.equal(await b.evaluate(() => texto()), TA1);
    assert.equal(await b.evaluate(() => auto().estado), "inactivo");

    // B y A editan la misma línea: A guarda primero y B entra en conflicto al recibir el remoto.
    const TB = "\uFEFFclass A { int b; }\n";
    const TA2 = "\uFEFFclass A { int a; }\n";
    await b.evaluate((texto) => editar(texto), TB);
    await a.evaluate((texto) => editar(texto), TA2);
    assert.equal((await a.evaluate(() => guardar())).ok, true);
    await b.waitForFunction(() => auto().estado === "conflicto");
    assert.equal(await b.evaluate(() => texto()), TB);
    assert.equal((await b.evaluate(() => guardar())).estado, "conflicto");
    const puertaCerrada = await b.evaluate(() => puerta());
    assert.equal(puertaCerrada.ok, false);
    assert.equal(puertaCerrada.estado, "conflicto");
    let bytes = await a.evaluate(() => bytes());
    assert.deepEqual(bytes.slice(0, 3), [0xEF, 0xBB, 0xBF]);
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(Uint8Array.from(bytes)), TA2);

    const infoVieja = await b.evaluate(() => conflicto());
    assert.equal(infoVieja.local, TB);
    assert.equal(infoVieja.remoto.texto, TA2);

    // El remoto avanza antes de resolver: la revisión vieja no autoriza a escribir.
    const TA3 = "\uFEFFclass A { int a3; }\n";
    await a.evaluate((texto) => editar(texto), TA3);
    assert.equal((await a.evaluate(() => guardar())).ok, true);
    await esperarHasta(async () => {
      const actual = await b.evaluate(() => conflicto());
      return actual?.remoto?.texto === TA3;
    }, "B ve el conflicto remoto fresco");
    const T_FINAL = "\uFEFFclass A { final; }\n";
    const obsoleta = await b.evaluate(({ texto, revision }) => resolver(texto, revision), {
      texto: T_FINAL, revision: infoVieja.remoto.revision,
    });
    assert.equal(obsoleta.ok, false);
    assert.equal(obsoleta.estado, "conflicto");
    assert.equal(obsoleta.remoto.texto, TA3);
    assert.equal(await b.evaluate(() => texto()), TB);
    bytes = await a.evaluate(() => bytes());
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(Uint8Array.from(bytes)), TA3);

    const infoFresca = await b.evaluate(() => conflicto());
    assert.equal(infoFresca.remoto.texto, TA3);
    const resuelto = await b.evaluate(({ texto, revision }) => resolver(texto, revision), {
      texto: T_FINAL, revision: infoFresca.remoto.revision,
    });
    assert.equal(resuelto.ok, true);
    const puertaFinal = await b.evaluate(() => puerta());
    assert.equal(puertaFinal.ok, true);
    bytes = await b.evaluate(() => bytes());
    assert.deepEqual(bytes.slice(0, 3), [0xEF, 0xBB, 0xBF]);
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(Uint8Array.from(bytes)), T_FINAL);
    await a.waitForFunction((esperado) => texto() === esperado, T_FINAL);
    assert.equal(await a.evaluate(() => texto()), T_FINAL);
    assert.equal((await a.evaluate(() => exportar())).ok, true);
    assert.equal((await b.evaluate(() => exportar())).ok, true);
    assert.ok((await a.evaluate(() => cambios.length)) > 0);
    assert.ok((await b.evaluate(() => cambios.length)) > 0);
    assert.ok((await b.evaluate(() => cambios.some((c) => c.motivo === "remoto"))));
    assert.deepEqual(await a.evaluate(() => errores), []);
    assert.deepEqual(await b.evaluate(() => errores), []);
    assert.deepEqual(erroresPagina, []);
    console.log("PASS: documentos-editor (fachada, dos pestañas reales): BOM exacto, canal nativo, conflicto en misma línea, revisión fresca y puerta");
  } finally {
    await browser?.close();
    await new Promise((resuelve) => servidor.close(resuelve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
