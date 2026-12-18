// Uso: CHROME=/ruta/binario node prueba-apariencia-workspace.cjs /ruta/sitio-empaquetado
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const tipos = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json", ".png": "image/png" };

async function probar(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "es-MX" });
  try {
    const pagina = await context.newPage(), errores = [], externas = [];
    pagina.on("pageerror", e => errores.push(e.message));
    await context.route("**/*", r => {
      if (r.request().url().startsWith(url)) return r.continue();
      externas.push(r.request().url());
      return r.abort();
    });
    await pagina.goto(url + "#crear");
    await pagina.waitForFunction(() => crossOriginIsolated && navigator.serviceWorker.controller);
    const menu = pagina.locator("#menu-apariencia");
    const resumen = menu.locator(":scope > summary");
    const ui = menu.locator("#tema-ui");
    const terminal = menu.locator("#tema-consola");
    const abierto = () => menu.evaluate(el => el.open);
    const enfocado = el => el.evaluate(nodo => nodo === document.activeElement);
    // Alcanzar el summary exclusivamente con Tab, sin .focus() ni clic.
    for (let i = 0; i < 150 && !await enfocado(resumen); ++i) await pagina.keyboard.press("Tab");
    assert.equal(await enfocado(resumen), true, "summary alcanzable con Tab");
    async function comprobarAnillo() {
      const anillo = await resumen.evaluate(el => {
        const css = getComputedStyle(el), muestra = document.createElement("span");
        muestra.style.color = "var(--apariencia-foco)";
        el.append(muestra);
        const color = getComputedStyle(muestra).color;
        muestra.remove();
        return [el.matches(":focus-visible"), css.outlineStyle, css.outlineWidth, css.outlineColor, color];
      });
      assert.deepEqual(anillo.slice(0, 3), [true, "solid", "2px"]);
      assert.equal(anillo[3], anillo[4]);
      return anillo[4];
    }
    const colores = new Set([await comprobarAnillo()]);
    await pagina.keyboard.press("Enter");
    assert.equal(await abierto(), true);
    await pagina.keyboard.press("Tab");
    assert.equal(await enfocado(ui), true);
    const paletas = ["apkc", "catppuccin", "rose-pine", "tokyo-night", "gruvbox",
      "taller", "terminal", "azul-refinado"];
    const temas = () => pagina.evaluate(() =>
      [document.documentElement.dataset.tema, document.documentElement.dataset.temaConsola]);
    for (const [i, nombre] of paletas.entries()) {
      if (i) await pagina.keyboard.press("ArrowDown");
      assert.deepEqual(await temas(), [nombre, "catppuccin"]);
      assert.equal(await enfocado(ui), true, "cambiar paleta no echa el foco");
      await pagina.keyboard.press("Shift+Tab");
      colores.add(await comprobarAnillo());
      await pagina.keyboard.press("Tab");
    }
    assert.equal(colores.size, 8);
    await pagina.keyboard.press("Tab");
    assert.equal(await enfocado(terminal), true);
    await pagina.keyboard.press("End");
    assert.deepEqual(await temas(), ["azul-refinado", "dracula"]);
    await terminal.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true });
    assert.equal(await abierto(), true, "Escape del IME no cierra Apariencia");
    await pagina.keyboard.press("Escape");
    assert.equal(await abierto(), false);
    assert.equal(await enfocado(resumen), true, "Escape devuelve el foco al summary");
    await comprobarAnillo();

    await pagina.keyboard.press("Enter");
    await pagina.keyboard.press("Control+Shift+p");
    const paleta = pagina.getByRole("dialog", { name: "Paleta de comandos" });
    await paleta.waitFor();
    await pagina.keyboard.press("Escape");
    await paleta.waitFor({ state: "hidden" });
    assert.equal(await abierto(), true, "Apariencia no toma Escape de la paleta");
    const externo = pagina.locator("nav.actividad [data-vista='crear']");
    await externo.click();
    assert.equal(await abierto(), false);
    assert.equal(await enfocado(externo), true, "clic fuera no devuelve el foco al summary");
    await pagina.reload();
    await pagina.waitForFunction(() => document.querySelector("#tema-ui")?.options.length === 10);
    assert.deepEqual(await ui.locator("option").evaluateAll(opciones => opciones.map(o => o.value)),
      [...paletas, "claro", "sistema"]);
    assert.deepEqual(await temas(), ["azul-refinado", "dracula"]);
    assert.deepEqual([await ui.inputValue(), await terminal.inputValue()], ["azul-refinado", "dracula"]);
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log("WORKSPACE_APARIENCIA_OK teclado, foco 2px, ocho interfaces, terminal independiente y recarga");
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
    await probar(browser, url);
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
