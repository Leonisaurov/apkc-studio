// CHROME=/ruta/chromium node prueba-panel-teclado.cjs /ruta/sitio-empaquetado
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const prefijo = "/apkc-studio/";
const tipos = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json", ".png": "image/png" };


async function probar(browser, url) {
  const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "es-MX" });
  try {
    const p = await contexto.newPage(), errores = [], externas = [];
    p.on("pageerror", e => errores.push(e.message));
    await contexto.route("**/*", r => {
      if (r.request().url().startsWith(url)) return r.continue();
      externas.push(r.request().url()); return r.abort();
    });
    await p.goto(url);
    await p.waitForFunction(() => crossOriginIsolated && navigator.serviceWorker.controller &&
      document.body.dataset.vista === "crear");
    await p.locator("#api-version").selectOption("33");
    await p.locator("#crear-proyecto").click();
    await p.waitForFunction(() => location.hash === "#pestana" &&
      estadoPestana.ruta?.endsWith("/AndroidManifest.xml"));
    const panel = p.locator("#panel-inferior");
    if (!(await panel.isVisible())) await p.locator("#alternar-panel").click();
    await panel.waitFor();
    const tabs = panel.getByRole("tab");
    const estado = () => tabs.evaluateAll(list => list.map(n => ({
      id: n.dataset.panel, tab: n.tabIndex, marcado: n.getAttribute("aria-selected") === "true",
    })));
    async function elegido(id, foco = true) {
      await p.waitForFunction(id => [...document.querySelectorAll("#panel-inferior .panel-tab")]
        .filter(b => b.tabIndex === 0 || b.getAttribute("aria-selected") === "true")
        .every(b => b.dataset.panel === id && b.tabIndex === 0 && b.getAttribute("aria-selected") === "true")
        && document.querySelector("#panel-" + id)?.classList.contains("activa"), id);
      const valores = await estado();
      assert.equal(valores.filter(x => x.tab === 0).length, 1);
      assert.equal(valores.filter(x => x.marcado).length, 1);
      assert.equal(await panel.locator(".panel-vista.activa").count(), 1);
      if (foco) assert.equal(await p.evaluate(() => document.activeElement.dataset.panel), id);
    }
    const idInicial = (await estado()).find(x => x.marcado).id;
    await p.locator("#panel-tab-" + idInicial).focus();
    await p.keyboard.press("Home");
    await elegido("salida");
    await p.keyboard.press("ArrowRight");
    await elegido("compilar");
    const foco = await p.locator("#panel-tab-compilar").evaluate(n => ({
      visible: n.matches(":focus-visible"), ancho: getComputedStyle(n).outlineWidth,
    }));
    assert.deepEqual(foco, { visible: true, ancho: "2px" });
    await p.keyboard.press("ArrowRight");
    await elegido("diagnostico");
    await p.keyboard.press("End");
    await elegido("firmar");
    await p.keyboard.press("ArrowRight");
    await elegido("salida");
    await p.keyboard.press("ArrowLeft");
    await elegido("firmar");
    // No tomar combinaciones del navegador ni flechas arriba/abajo.
    for (const tecla of ["Control+ArrowLeft", "ArrowDown"]) {
      await p.keyboard.press(tecla); await elegido("firmar");
    }
    await p.locator("#panel-tab-historial").click();
    await elegido("historial");
    await p.keyboard.press("Tab");
    assert.equal(await p.evaluate(() => document.activeElement.matches("#panel-inferior .panel-tab")), false);
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log("WORKSPACE_PANEL_TECLADO_OK — flechas, Inicio/Fin, foco y clic comparten selección");
  } finally { await contexto.close(); }
}

async function main() {
  assert.ok(process.argv[2], "Indica el directorio del sitio empaquetado");
  const dist = await fs.realpath(process.argv[2]);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method !== "GET" || !url.pathname.startsWith(prefijo)) return res.writeHead(404).end();
    const archivo = path.resolve(dist, url.pathname.slice(prefijo.length) || "index.html");
    if (!archivo.startsWith(dist + path.sep)) return res.writeHead(404).end();
    try {
      const bytes = await fs.readFile(archivo);
      res.writeHead(200, {
        "Content-Type": tipos[path.extname(archivo)] || "application/octet-stream",
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      });
      res.end(bytes);
    } catch (e) { res.writeHead(e.code === "ENOENT" ? 404 : 500).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
    await probar(browser, `http://127.0.0.1:${server.address().port}${prefijo}`);
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
