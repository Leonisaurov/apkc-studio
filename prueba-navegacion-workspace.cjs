// Uso: CHROME=/ruta/binario node prueba-navegacion-workspace.cjs /ruta/sitio-empaquetado
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const tipos = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json", ".png": "image/png" };

async function probar(browser, url, movil) {
  const context = await browser.newContext({
    viewport: movil ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: movil, hasTouch: movil, locale: "es-MX",
  });
  try {
    const pagina = await context.newPage(), errores = [], externas = [];
    pagina.on("pageerror", e => errores.push(e.message));
    await context.route("**/*", r => {
      if (r.request().url().startsWith(url)) return r.continue();
      externas.push(r.request().url());
      return r.abort();
    });
    await pagina.addInitScript(() => {
      window.rutasEmitidas = [];
      document.addEventListener("apkc:vista", e => rutasEmitidas.push(e.detail.vista));
    });
    await pagina.goto(url + "#form");
    await pagina.waitForFunction(() =>
      crossOriginIsolated && navigator.serviceWorker.controller && document.body.dataset.vista === "crear");
    assert.deepEqual(await pagina.evaluate(() => rutasEmitidas), ["crear"]);
    await pagina.locator("#api-version").selectOption("33");
    await pagina.locator("#crear-proyecto").click();
    await pagina.waitForFunction(() =>
      location.hash === "#pestana" && estadoPestana.ruta?.endsWith("/AndroidManifest.xml") &&
      !document.getElementById("codigo").readOnly);
    const nav = pagina.getByRole("navigation", { name: "Vistas" });
    assert.deepEqual(await pagina.locator("button[data-vista]").evaluateAll(botones =>
      botones.map(b => [b.dataset.vista, !!b.closest("nav.actividad")])),
    [["crear", true], ["pestana", true], ["vista", true], ["apps", true], ["deps", true]]);
    assert.equal(await nav.locator('[aria-current="page"]').getAttribute("data-vista"), "pestana");
    const editor = pagina.locator("#codigo");
    const original = await editor.inputValue();
    const paso = await pagina.evaluate(() => history.length);
    assert.ok(await pagina.evaluate(() => window.abrir("/proyecto/res/layout/main.xml")));
    const tabs = pagina.getByRole("tablist", { name: "Ficheros abiertos" });
    assert.equal(await tabs.getByRole("tab").count(), 2);
    const tabInicial = tabs.getByRole("tab", { name: /AndroidManifest.xml/ });
    if (movil) await tabInicial.tap(); else await tabInicial.click();
    await pagina.waitForFunction(() => estadoPestana.ruta?.endsWith("/AndroidManifest.xml") &&
      !document.getElementById("codigo").readOnly);
    assert.equal(await pagina.evaluate(() => history.length), paso);
    assert.equal(await editor.inputValue(), original);
    await editor.fill(original + "\n<!-- persistida -->\n");
    await pagina.waitForFunction(() => hayDocumentosSucios());
    assert.ok(await pagina.evaluate(() => window.guardar()));
    await pagina.waitForFunction(() =>
      document.getElementById("estado-pestana-cab").textContent === document.getElementById("estado-pestana").textContent &&
      /guardad/i.test(document.getElementById("estado-pestana-cab").textContent));
    assert.equal(await pagina.locator("#estado-pestana-cab").isVisible(), !movil);
    const modificado = original + "\n<!-- prueba workspace -->\n";
    await editor.fill(modificado);
    await pagina.waitForFunction(() => hayDocumentosSucios());
    // Guardamos la referencia del documento, no solo su nombre o su texto.
    await pagina.evaluate(() => { window.documentoInicial = documentoActivo(); });
    await pagina.evaluate(() => { rutasEmitidas.length = 0; });
    const longitud = await pagina.evaluate(() => history.length);
    const clickRuta = async vista => {
      const boton = nav.locator(`button[data-vista="${vista}"]:visible`);
      if (movil) await boton.tap(); else await boton.press("Enter");
      await pagina.waitForFunction(v => document.body.dataset.vista === v && location.hash === "#" + v, vista);
      assert.equal(await nav.locator('[aria-current="page"]').getAttribute("data-vista"), vista);
    };
    if (movil) {
      const archivos = nav.getByRole("button", { name: "Gestor de archivos" });
      await archivos.tap();
      assert.equal(await archivos.getAttribute("aria-pressed"), "true");
      assert.deepEqual(await pagina.evaluate(() =>
        [location.hash, document.documentElement.dataset.movilSuperficie, history.length]),
      ["#pestana", "archivos", longitud]);
      await clickRuta("pestana");
      assert.equal(await pagina.evaluate(() => document.documentElement.dataset.movilSuperficie), "pestana");
      assert.equal(await archivos.getAttribute("aria-pressed"), "false");
    }
    await clickRuta("deps");
    await clickRuta("deps");
    await clickRuta("apps");
    assert.equal(await pagina.evaluate(() => history.length), longitud + 2);
    await pagina.goBack();
    await pagina.waitForFunction(() => document.body.dataset.vista === "deps");
    await pagina.goBack();
    await pagina.waitForFunction(() => document.body.dataset.vista === "pestana");
    await pagina.goForward();
    await pagina.waitForFunction(() => document.body.dataset.vista === "deps");
    await pagina.goBack();
    await pagina.waitForFunction(() => document.body.dataset.vista === "pestana");
    assert.deepEqual(await pagina.evaluate(() => rutasEmitidas),
      ["deps", "apps", "deps", "pestana", "deps", "pestana"]);
    assert.equal(await editor.inputValue(), modificado);
    assert.equal(await tabs.getByRole("tab").count(), 2);
    assert.equal(await tabInicial.getAttribute("aria-selected"), "true");
    assert.equal(await pagina.evaluate(() => documentoActivo() === documentoInicial && hayDocumentosSucios()), true);
    await pagina.evaluate(() => { location.hash = "#no-es-una-vista"; });
    await pagina.waitForFunction(() => document.body.dataset.vista === "crear");
    assert.equal(await pagina.evaluate(() => documentoActivo() === documentoInicial && hayDocumentosSucios()), true);
    assert.ok(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const tieneCache = await pagina.evaluate(async () =>
      !!(await caches.match(new URL("workspace-comandos.mjs", location.href))));
    assert.equal(tieneCache, true, "workspace-comandos debe estar en la caché real");
    if (!movil) {
      await clickRuta("vista");
      await pagina.getByRole("button", { name: "Abrir el emulador en modo teléfono" }).click();
      await pagina.waitForFunction(() => document.documentElement.classList.contains("modo-telefono"));
      assert.equal(await nav.isVisible(), false);
      assert.equal(await pagina.locator(".cabecera-estado").isVisible(), false);
      await pagina.getByRole("button", { name: "Salir del modo teléfono" }).click();
      await pagina.waitForFunction(() => !document.documentElement.classList.contains("modo-telefono"));
      assert.equal(await nav.isVisible(), true);
      assert.equal(await nav.locator('[aria-current="page"]').getAttribute("data-vista"), "vista");
      assert.equal(await pagina.evaluate(() => document.activeElement.id), "modo-telefono");
    }
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log(`WORKSPACE_ROUTER_OK ${movil ? "movil" : "escritorio"} — rutas, historial, documento, caché y viewport`);
  } finally { await context.close(); }
}

async function main() {
  assert.ok(process.argv[2], "Indica el directorio del sitio empaquetado");
  const dist = await fs.realpath(process.argv[2]);
  const prefijo = "/apkc-studio/";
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
    const url = `http://127.0.0.1:${server.address().port}${prefijo}`;
    await probar(browser, url, false);
    await probar(browser, url, true);
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
