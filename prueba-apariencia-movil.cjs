// Uso: CHROME=/ruta/binario node prueba-apariencia-movil.cjs /ruta/sitio-empaquetado
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const tipos = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json", ".png": "image/png" };

async function probar(browser, url, width) {
  const context = await browser.newContext({ viewport: { width, height: 640 },
    isMobile: true, hasTouch: true, colorScheme: "light", locale: "es-MX" });
  try {
    const pagina = await context.newPage(), errores = [], externas = [];
    pagina.on("pageerror", e => errores.push(e.message));
    await context.route("**/*", r => {
      if (r.request().url().startsWith(url)) return r.continue();
      externas.push(r.request().url());
      return r.abort();
    });
    const tema = esperado => pagina.waitForFunction(v => document.documentElement.dataset.tema === v, esperado);
    const cabe = async () => assert.ok(await pagina.evaluate(() => {
      const area = document.querySelector("#crear");
      return document.documentElement.scrollWidth <= innerWidth &&
        (!area.clientWidth || area.scrollWidth <= area.clientWidth);
    }));
    await pagina.goto(url + "#crear");
    await pagina.waitForFunction(() => crossOriginIsolated && navigator.serviceWorker.controller);
    const menu = pagina.locator("#menu-apariencia"), resumen = menu.locator(":scope > summary");
    const ui = menu.locator("#tema-ui"), terminal = menu.locator("#tema-consola");
    const apertura = () => menu.evaluate(el => el.open);
    const trasladado = (selector) => pagina.waitForFunction(s =>
      document.querySelector("#menu-apariencia")?.parentElement.matches(s), selector);
    await trasladado("#apariencia-inicio-movil");
    await resumen.tap();
    assert.equal(await apertura(), true);
    assert.ok((await resumen.boundingBox()).height >= 44);
    assert.equal(await menu.count(), 1);
    await cabe();
    await ui.tap();
    assert.equal(await ui.evaluate(el => el === document.activeElement), true);
    // La lista de un select nativo vive fuera del DOM en Chromium. Elegimos
    // opciones con Playwright; apertura y navegación de Studio son toques reales.
    await ui.selectOption("sistema");
    await tema("claro");
    await terminal.selectOption("dracula");
    assert.equal(await terminal.inputValue(), "dracula");

    await pagina.evaluate(() => { window.menuOriginal = document.querySelector("#menu-apariencia"); });
    await ui.focus();
    await pagina.setViewportSize({ width: 1440, height: 900 });
    await trasladado(".estado-der");
    assert.equal(await ui.evaluate(el => el === document.activeElement), true, "foco al mover a escritorio");
    assert.equal(await apertura(), true);
    await pagina.setViewportSize({ width, height: 640 });
    await trasladado("#apariencia-inicio-movil");
    assert.equal(await ui.evaluate(el => el === document.activeElement), true, "foco al volver al móvil");
    assert.equal(await menu.evaluate(el => el === window.menuOriginal), true, "mismo details");
    assert.equal(await ui.inputValue(), "sistema");
    assert.equal(await terminal.inputValue(), "dracula");
    await cabe();
    await pagina.keyboard.press("Escape");
    assert.equal(await apertura(), false);
    assert.equal(await resumen.evaluate(el => el === document.activeElement), true);
    await pagina.locator("#api-version").selectOption("33");
    await pagina.locator("#crear-proyecto").tap();
    await pagina.waitForFunction(() => location.hash === "#pestana");
    assert.equal(await resumen.isVisible(), false);

    const nav = pagina.getByRole("navigation", { name: "Vistas" });
    await pagina.setViewportSize({ width: 844, height: 390 });
    await nav.locator('[data-vista="vista"]').tap();
    await pagina.locator("#modo-telefono").tap();
    await pagina.locator("#telefono-salir").waitFor();
    await pagina.setViewportSize({ width, height: 640 });
    await trasladado("#apariencia-inicio-movil");
    assert.equal(await resumen.isVisible(), false);
    await pagina.locator("#telefono-salir").tap();
    await nav.locator('[data-vista="crear"]').tap();
    await resumen.waitFor();
    await cabe();
    await pagina.reload();
    // La restauración de OPFS abre Editor por su cuenta; esperar ese efecto antes del toque.
    await pagina.waitForFunction(() => location.hash === "#pestana" && estadoPestana.ruta === "/proyecto/AndroidManifest.xml" &&
      !document.getElementById("codigo").readOnly);
    await trasladado("#apariencia-inicio-movil");
    await nav.locator('[data-vista="crear"]').tap();
    await resumen.tap();
    assert.equal(await ui.inputValue(), "sistema");
    assert.equal(await terminal.inputValue(), "dracula");
    await pagina.emulateMedia({ colorScheme: "dark" });
    await tema("apkc");
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log(`WORKSPACE_APARIENCIA_MOVIL_OK ${width} — toque, preferencias, foco, modo teléfono y nodo único`);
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
    await probar(browser, url, 320);
    await probar(browser, url, 390);
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
