// Uso: CHROME=/ruta/binario node prueba-responsive-workspace.cjs /ruta/sitio-empaquetado
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const tipos = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json", ".png": "image/png" };

async function probar(browser, url, width, height, movil) {
  const context = await browser.newContext({ viewport: { width, height },
    isMobile: movil, hasTouch: movil, locale: "es-MX" });
  try {
    const pagina = await context.newPage(), errores = [], externas = [];
    pagina.on("pageerror", e => errores.push(e.message));
    await context.route("**/*", r => {
      if (r.request().url().startsWith(url)) return r.continue();
      externas.push(r.request().url());
      return r.abort();
    });
    const tocar = elemento => movil ? elemento.tap() : elemento.click();
    const ajustar = async (ancho, alto) => {
      await pagina.setViewportSize({ width: ancho, height: alto });
      await pagina.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [ancho, alto]);
    };
    const visibleSinDesborde = async () => assert.ok(await pagina.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth));
    await pagina.goto(url + "#crear");
    await pagina.waitForFunction(() => crossOriginIsolated && navigator.serviceWorker.controller);
    await pagina.locator("#api-version").selectOption("33");
    await tocar(pagina.locator("#crear-proyecto"));
    const editor = pagina.locator("#codigo");
    await pagina.waitForFunction(() =>
      location.hash === "#pestana" && !document.getElementById("codigo").readOnly);
    const texto = (await editor.inputValue()) + "\n<!-- responsive -->";
    await editor.fill(texto);
    await pagina.waitForFunction(() => hayDocumentosSucios());
    await visibleSinDesborde();
    if (movil) {
      await ajustar(844, 390);
      assert.equal(await editor.evaluate(el => el === document.activeElement), true, "foco del editor al rotar");
      await visibleSinDesborde();
      await ajustar(width, height);
    }
    await pagina.keyboard.press("Control+Shift+p");
    const paleta = pagina.getByRole("dialog", { name: "Paleta de comandos" });
    const buscar = paleta.getByRole("combobox");
    await paleta.waitFor();
    assert.equal(await buscar.evaluate(el => el === document.activeElement), true);
    if (movil) {
      await ajustar(844, 390);
      assert.equal(await buscar.evaluate(el => el === document.activeElement), true, "foco de paleta al rotar");
      await ajustar(width, height);
    }
    const nav = pagina.getByRole("navigation", { name: "Vistas" });
    const celda = nav.locator('button[data-vista="crear"]');
    const impacto = await celda.evaluate(el => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("#paleta")?.id;
    });
    assert.equal(impacto, "paleta", "la navegación no recibe toques debajo de la paleta modal");
    await pagina.keyboard.press("Escape");
    await paleta.waitFor({ state: "hidden" });
    assert.equal(await editor.evaluate(el => el === document.activeElement), true);
    assert.equal(await editor.inputValue(), texto);
    await visibleSinDesborde();
    // En el móvil angosto la superficie Pantalla ya ocupa todo el viewport: la
    // entrada explícita se verifica en el mismo contexto táctil al girar.
    if (movil) await ajustar(844, 390);
    await tocar(nav.locator('button[data-vista="vista"]'));
    await tocar(pagina.locator("#modo-telefono"));
    await pagina.locator("#telefono-salir").waitFor();
    if (movil) await ajustar(width, height);
    assert.equal(await nav.isVisible(), false);
    await visibleSinDesborde();
    const salir = pagina.locator("#telefono-salir");
    await tocar(salir);
    await salir.waitFor({ state: "hidden" });
    assert.equal(await nav.isVisible(), true);
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log(`WORKSPACE_RESPONSIVE_OK ${width}×${height} ${movil ? "táctil" : "escritorio"} — foco, modal, rotación y modo teléfono`);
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
    await probar(browser, url, 320, 260, true);
    await probar(browser, url, 390, 340, true);
    await probar(browser, url, 1440, 900, false);
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
