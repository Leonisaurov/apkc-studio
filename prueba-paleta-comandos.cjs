// Uso: CHROME=/ruta/binario node prueba-paleta-comandos.cjs /ruta/sitio-empaquetado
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
    await pagina.goto(url);
    await pagina.waitForFunction(() =>
      crossOriginIsolated && navigator.serviceWorker.controller && document.body.dataset.vista === "crear");
    await pagina.locator("#api-version").selectOption("33");
    await pagina.locator("#crear-proyecto").click();
    await pagina.waitForFunction(() => location.hash === "#pestana" && estadoPestana.ruta?.endsWith("/AndroidManifest.xml"));

    const rutas = ["/proyecto/a.txt", "/proyecto/b.txt"];
    await pagina.evaluate(async rutas => {
      for (const [i, ruta] of rutas.entries()) {
        await hospedador.escribir(ruta, new TextEncoder().encode("original " + i));
      }
    }, rutas);
    const editor = pagina.locator("#codigo");
    const caja = pagina.locator("#paleta");
    const entrada = caja.getByRole("combobox", { name: "Buscar comando" });
    async function abrir(ruta) {
      assert.ok(await pagina.evaluate(r => window.abrir(r), ruta));
      await pagina.waitForFunction(r => estadoPestana.ruta === r &&
        !document.getElementById("codigo").readOnly, ruta);
    }
    async function paleta() {
      await pagina.keyboard.press("Control+Shift+P");
      await caja.waitFor();
      assert.equal(await caja.getByRole("option").count(), 6);
      await entrada.fill("guardar");
      assert.equal(await entrada.getAttribute("aria-activedescendant"), "comando-editor.guardar");
      assert.equal(await entrada.getAttribute("aria-expanded"), "true");
    }
    async function leer() {
      return pagina.evaluate(async rutas => {
        return Promise.all(rutas.map(async ruta => new TextDecoder().decode((await hospedador.leer(ruta)).bytes)));
      }, rutas);
    }
    await abrir(rutas[0]);
    await editor.fill("edición A");
    await abrir(rutas[1]);
    await editor.fill("edición B");
    await abrir(rutas[0]);
    await editor.focus();
    await editor.evaluate(n => n.dispatchEvent(new KeyboardEvent("keydown", {
      key: "P", ctrlKey: true, shiftKey: true, isComposing: true, bubbles: true,
    })));
    assert.equal(await caja.isVisible(), false);
    await editor.focus();
    await paleta();
    await entrada.evaluate(n => n.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", isComposing: true, bubbles: true,
    })));
    assert.ok(await caja.isVisible());
    await entrada.press("Escape");
    await caja.waitFor({ state: "hidden" });
    assert.equal(await pagina.evaluate(() => document.activeElement.id), "codigo");

    // El adaptador se abrió sobre A. Aunque B esté activo antes de elegir,
    // ni A ni B se deben escribir al ejecutar una selección de A.
    await paleta();
    await abrir(rutas[1]);
    await entrada.press("Enter");
    await caja.waitFor({ state: "hidden" });
    await pagina.waitForFunction(() => document.getElementById("estado-pestana").textContent.includes("documento activo cambió"));
    assert.deepEqual(await leer(), ["original 0", "original 1"]);
    assert.equal(await editor.inputValue(), "edición B");

    await paleta();
    const opcionRetirada = await caja.getByRole("option", { name: /Guardar fichero/ }).elementHandle();
    await entrada.fill("guardar fichero"); // cambia nodos, no la apertura
    await opcionRetirada.evaluate(n => n.click());
    assert.ok(await caja.isVisible());
    await entrada.press("Escape");
    await paleta();
    await opcionRetirada.evaluate(n => n.click());
    assert.ok(await caja.isVisible());
    await entrada.press("Enter");
    await caja.waitFor({ state: "hidden" });
    await pagina.waitForFunction(() => documentoActivo()?.sucio === false);
    assert.deepEqual(await leer(), ["original 0", "edición B"]);
    await abrir(rutas[0]);
    assert.equal(await editor.inputValue(), "edición A");

    // Se conserva la vía legacy de guardar un búfer sin pestaña: pide ruta.
    await pagina.evaluate(() => {
      limpiarEstadoEditor();
      EDITOR.poner("desde búfer sin nombre");
    });
    await paleta();
    const nombreNuevo = "/proyecto/sin-nombre.txt";
    let promptVisto = false;
    pagina.once("dialog", async dialogo => {
      promptVisto = dialogo.type() === "prompt" && dialogo.message().includes("Ruta dentro del proyecto");
      await dialogo.accept(nombreNuevo);
    });
    await entrada.press("Enter");
    await pagina.waitForFunction(r => estadoPestana.ruta === r && !hayDocumentosSucios(), nombreNuevo);
    assert.ok(promptVisto, "debe conservar el prompt de nombre");
    const nuevo = await pagina.evaluate(async r => new TextDecoder().decode((await hospedador.leer(r)).bytes), nombreNuevo);
    assert.equal(nuevo, "desde búfer sin nombre");
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log(`WORKSPACE_PALETA_OK ${movil ? "movil" : "escritorio"} — identidad, guardado, foco e IME`);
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
