// CHROME=/ruta/chromium node prueba-tablet-teclado.cjs /ruta/sitio-empaquetado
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
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 },
    isMobile: true, hasTouch: true, locale: "es-MX" });
  try {
    const pagina = await context.newPage();
    const errores = [], externas = [];
    pagina.on("pageerror", error => errores.push(error.message));
    await context.route("**/*", ruta => {
      if (ruta.request().method() === "GET" && ruta.request().url().startsWith(url)) return ruta.continue();
      externas.push(ruta.request().url());
      return ruta.abort();
    });
    const girar = async (ancho, alto) => {
      await pagina.setViewportSize({ width: ancho, height: alto });
      await pagina.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [ancho, alto]);
      assert.ok(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        "rotar no debe añadir desbordamiento horizontal");
    };
    const enfocado = (el) => el.evaluate(nodo => nodo === document.activeElement);
    const editor = pagina.locator("#codigo");
    const seleccion = () => editor.evaluate(el => [el.selectionStart, el.selectionEnd, el.selectionDirection]);

    await pagina.goto(url + "#crear");
    await pagina.waitForFunction(() => crossOriginIsolated && navigator.serviceWorker.controller);
    // Esperar OPFS antes de tocar Crear en un perfil frío.
    await pagina.waitForFunction(() => !!window.hospedador && !document.querySelector("#crear-proyecto")?.disabled);
    await pagina.locator("#api-version").selectOption("33");
    await pagina.locator("#crear-proyecto").tap();
    await pagina.waitForFunction(() => location.hash === "#pestana" &&
      estadoPestana.ruta?.endsWith("/AndroidManifest.xml") && !document.querySelector("#codigo").readOnly);

    // Un toque enfoca el editor y un teclado físico o externo puede modificarlo.
    await editor.tap();
    assert.equal(await enfocado(editor), true);
    await pagina.keyboard.press("Control+End");
    await pagina.keyboard.insertText("\n<!-- Tableta -->");
    await pagina.waitForFunction(() => hayDocumentosSucios());
    const texto = await editor.inputValue();
    assert.ok(texto.endsWith("<!-- Tableta -->"));
    await pagina.keyboard.press("Shift+ArrowLeft");
    const marca = await seleccion();
    assert.equal(marca[1] - marca[0], 1, "dejamos una selección no colapsada en el documento");
    await pagina.evaluate(() => { window.documentoTableta = documentoActivo(); });

    await pagina.keyboard.press("Control+Shift+p");
    const paleta = pagina.getByRole("dialog", { name: "Paleta de comandos" });
    const buscar = paleta.getByRole("combobox");
    await paleta.waitFor();
    assert.equal(await enfocado(buscar), true);
    await pagina.keyboard.insertText("fichero");
    await pagina.waitForFunction(() =>
      [...document.querySelectorAll("#paleta [role=option]")].filter(el => /(?:Abrir|Guardar) fichero/.test(el.textContent)).length === 2);

    await girar(768, 1024);
    assert.equal(await enfocado(buscar), true, "la rotación no roba el foco al buscador");
    assert.equal(await buscar.inputValue(), "fichero");
    const primero = await buscar.getAttribute("aria-activedescendant");
    assert.ok(primero);
    await pagina.keyboard.press("ArrowDown");
    const siguiente = await buscar.getAttribute("aria-activedescendant");
    assert.ok(siguiente && siguiente !== primero, "el teclado sigue navegando los resultados tras girar");
    await pagina.keyboard.press("Tab");
    assert.equal(await enfocado(buscar), true, "Tab no sale de la paleta modal");

    await pagina.keyboard.press("Escape");
    await paleta.waitFor({ state: "hidden" });
    assert.equal(await enfocado(editor), true, "Escape devuelve el foco al editor");
    assert.deepEqual(await seleccion(), marca, "el cursor y la dirección de la selección sobreviven la rotación");
    assert.equal(await editor.inputValue(), texto);
    assert.equal(await pagina.evaluate(() => documentoActivo() === documentoTableta && hayDocumentosSucios()), true);

    // El mismo documento puede seguir editándose por toque tras volver a horizontal.
    await girar(1024, 768);
    assert.deepEqual(await seleccion(), marca);
    assert.equal(await enfocado(editor), true);
    await editor.tap();
    await pagina.keyboard.press("Control+End");
    await pagina.keyboard.insertText("\n<!-- Continuación -->");
    assert.equal(await editor.inputValue(), texto + "\n<!-- Continuación -->");
    assert.equal(await pagina.evaluate(() => documentoActivo() === documentoTableta && hayDocumentosSucios()), true);
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log("WORKSPACE_TABLET_KEYBOARD_OK 1024×768 → 768×1024 → 1024×768 — selección, foco y edición táctil sin perder el documento");
  } finally {
    await context.close();
  }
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
