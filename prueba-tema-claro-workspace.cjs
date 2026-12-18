// Uso: CHROME=/ruta/binario node prueba-tema-claro-workspace.cjs /ruta/sitio-empaquetado
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const tipos = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json", ".png": "image/png" };

async function probar(browser, url, tactil) {
  const viewport = tactil ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const context = await browser.newContext({ viewport, hasTouch: tactil, isMobile: tactil,
    colorScheme: "light", locale: "es-MX" });
  try {
    const pagina = await context.newPage(), errores = [], externas = [];
    pagina.on("pageerror", e => errores.push(e.message));
    await context.route("**/*", r => {
      if (r.request().url().startsWith(url)) return r.continue();
      externas.push(r.request().url());
      return r.abort();
    });
    const tema = esperado => pagina.waitForFunction(v => document.documentElement.dataset.tema === v, esperado);
    await pagina.goto(url + "#crear");
    await pagina.waitForFunction(() => crossOriginIsolated && navigator.serviceWorker.controller);
    await tema("apkc"); // una instalación nueva sigue en Oscuro aunque el sistema sea claro
    if (tactil) {
      // La barra de estado que aloja el selector está oculta en móvil. Fixture
      // de preferencia guardada; no simula la edición de un selector invisible.
      await pagina.evaluate(() => localStorage.setItem("apkc-studio/tema", "sistema"));
      await pagina.reload();
      await tema("claro");
      await pagina.emulateMedia({ colorScheme: "dark" });
      await tema("apkc");
      await pagina.emulateMedia({ colorScheme: "light" });
      await tema("claro");
      const activos = pagina.locator("nav.actividad button[data-vista]:visible");
      assert.equal(await activos.count(), 5);
      await activos.filter({ hasText: "Editor" }).tap();
      await pagina.waitForFunction(() => location.hash === "#pestana");
      assert.ok(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errores, []);
      assert.deepEqual(externas, []);
      console.log("WORKSPACE_CLARO_OK móvil 390 — Sistema persistido y navegación");
      return;
    }

    const menu = pagina.locator("#menu-apariencia"), resumen = menu.locator(":scope > summary");
    const ui = menu.locator("#tema-ui"), terminal = menu.locator("#tema-consola");
    await pagina.locator("#api-version").selectOption("33");
    await pagina.locator("#crear-proyecto").click();
    await pagina.waitForFunction(() =>
      location.hash === "#pestana" && !document.getElementById("codigo").readOnly &&
      !!document.querySelector("#arbol-pestana a.dir"));
    const canvas = pagina.locator("#vista-previa");
    const esquemaGuest = await canvas.evaluate(el => getComputedStyle(el).colorScheme);
    const html = await pagina.evaluateHandle(() => document.documentElement);
    const consola = pagina.locator("#consola-pestana");
    const colorConsola = () => consola.evaluate(el => {
      const c = getComputedStyle(el);
      return [c.color, c.backgroundColor, c.getPropertyValue("--ansi-9").trim()];
    });
    const consolaOscura = await colorConsola();
    await resumen.click();
    assert.deepEqual(await ui.locator("option").evaluateAll(opciones => opciones.map(o => o.value)),
      ["apkc", "catppuccin", "rose-pine", "tokyo-night", "gruvbox", "taller", "terminal", "azul-refinado", "claro", "sistema"]);
    await ui.selectOption("claro");
    await tema("claro");
    await pagina.emulateMedia({ colorScheme: "dark" });
    assert.equal(await html.evaluate(el => el.dataset.tema), "claro");
    assert.equal(await canvas.evaluate(el => getComputedStyle(el).colorScheme), esquemaGuest);
    assert.deepEqual(await colorConsola(), consolaOscura);
    await terminal.selectOption("dracula");
    const consolaDracula = await colorConsola();
    assert.notDeepEqual(consolaDracula.slice(1), consolaOscura.slice(1));
    assert.equal(consolaDracula[0], consolaOscura[0]);
    // Tab real, sin .focus(), para medir el foco visible frente a su fondo inmediato.
    await ui.press("Shift+Tab");
    const editor = pagina.locator("#codigo");
    await editor.fill("<?xml version=\"1.0\"?>\n<!-- comentario -->\n<LinearLayout xmlns:android=\"http://schemas.android.com/apk/res/android\" android:layout_width=\"match_parent\" />");
    await pagina.waitForSelector(".resalto .atributo");
    // La salida es la consola real; solo la línea ANSI usada como referencia es un fixture.
    await consola.evaluate(el => {
      const muestra = document.createElement("span");
      muestra.className = "consola-fg-9";
      muestra.textContent = "ANSI rojo";
      el.appendChild(muestra);
    });
    await pagina.locator("#dialogo-sdk").evaluate(el => el.showModal());
    const medidas = await pagina.evaluate(() => {
      const luminancia = rgb => {
        const valores = rgb.match(/[\d.]+/g).slice(0, 3).map(x => Number(x) / 255)
          .map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
        return valores[0] * .2126 + valores[1] * .7152 + valores[2] * .0722;
      };
      const css = selector => {
        const el = document.querySelector(selector);
        if (!el) throw new Error("No existe " + selector);
        return getComputedStyle(el);
      };
      const pares = [
        ["título", ".barra-titulo .titulo b", ".barra-titulo"],
        ["riel (icono)", "nav.actividad [data-vista='crear']", "nav.actividad", "color", 3],
        ["árbol archivo", "#arbol-pestana a:not(.dir):not(.activo)", ".lateral"],
        ["árbol directorio", "#arbol-pestana a.dir", ".lateral"],
        ["editor", ".resalto", ".resalto"],
        ["editor cursor", "#codigo", ".resalto", "caretColor", 3],
        ["editor números de línea", ".numeros", ".numeros"],
        ["sintaxis comentario", ".resalto .comentario", ".resalto"],
        ["sintaxis etiqueta", ".resalto .etiqueta", ".resalto"],
        ["sintaxis atributo", ".resalto .atributo", ".resalto"],
        ["sintaxis cadena", ".resalto .cadena", ".resalto"],
        ["consola", "#consola-pestana", "#consola-pestana"],
        ["consola ANSI rojo", "#consola-pestana .consola-fg-9", "#consola-pestana"],
        ["diálogo SDK", "#dialogo-sdk h2", "#dialogo-sdk"],
        ["diálogo SDK secundario", "#dialogo-sdk p", "#dialogo-sdk"],
        ["texto sobre jade", "#crear-proyecto", "#crear-proyecto"],
      ];
      return pares.map(([nombre, frente, fondo, prop = "color", minimo = 4.5]) => {
        const a = luminancia(css(frente)[prop]), b = luminancia(css(fondo).backgroundColor);
        return [nombre, (Math.max(a,b) + .05) / (Math.min(a,b) + .05), minimo];
      });
    });
    for (const [nombre, valor, minimo] of medidas) assert.ok(valor >= minimo, `${nombre}: ${valor} < ${minimo}`);
    assert.equal(await pagina.locator("#crear-proyecto").evaluate(el => getComputedStyle(el).color), "rgb(255, 255, 255)");
    await pagina.keyboard.press("Escape");
    await menu.evaluate(el => { el.open = true; });
    await ui.focus();
    await pagina.keyboard.press("Shift+Tab");
    const foco = await resumen.evaluate(el => {
      const css = getComputedStyle(el);
      const nums = v => v.match(/\d+/g).slice(0,3).map(Number);
      const L = v => nums(v).map(n => n / 255).map(x => x <= .04045 ? x / 12.92 : ((x+.055)/1.055)**2.4)
        .reduce((s,x,i) => s + x * [.2126,.7152,.0722][i],0);
      const a = L(css.outlineColor), b = L(getComputedStyle(el.closest(".barra-estado")).backgroundColor);
      return [el.matches(":focus-visible"), css.outlineWidth, (Math.max(a,b)+.05)/(Math.min(a,b)+.05)];
    });
    assert.deepEqual(foco.slice(0, 2), [true, "2px"]);
    assert.ok(foco[2] >= 3, "contraste del anillo");

    await ui.selectOption("sistema");
    await tema("apkc");
    await pagina.emulateMedia({ colorScheme: "light" });
    await tema("claro");
    assert.deepEqual(await colorConsola(), consolaDracula);
    await pagina.reload();
    await tema("claro");
    await pagina.waitForFunction(() => document.querySelector("#tema-ui")?.value === "sistema");
    assert.equal(await terminal.inputValue(), "dracula");
    await pagina.emulateMedia({ colorScheme: "dark" });
    await tema("apkc");
    assert.equal(await ui.inputValue(), "sistema");
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log("WORKSPACE_CLARO_OK escritorio — " +
      [...medidas, ["foco", foco[2]]].map(([n,v]) => `${n} ${v.toFixed(2)}:1`).join("; "));
  } finally { await context.close(); }
}

async function probarSinPersistencia(browser, url) {
  const context = await browser.newContext({ viewport: {width: 1440, height: 900}, colorScheme: "dark" });
  try {
    await context.route("**/*", r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await context.addInitScript(() => {
      const escribir = Storage.prototype.setItem;
      Storage.prototype.setItem = function (clave, valor) {
        if (clave === "apkc-studio/tema") throw new DOMException("Guardado bloqueado", "SecurityError");
        return escribir.call(this, clave, valor);
      };
    });
    const pagina = await context.newPage();
    await pagina.goto(url);
    await pagina.locator("#menu-apariencia > summary").click();
    const ui = pagina.locator("#tema-ui");
    await ui.selectOption("sistema");
    assert.equal(await pagina.evaluate(() => localStorage.getItem("apkc-studio/tema")), null);
    await pagina.emulateMedia({colorScheme: "light"});
    await pagina.waitForFunction(() => document.documentElement.dataset.tema === "claro");
    assert.equal(await ui.inputValue(), "sistema");
    await pagina.emulateMedia({colorScheme: "dark"});
    await pagina.waitForFunction(() => document.documentElement.dataset.tema === "apkc");
    console.log("WORKSPACE_CLARO_OK sin guardado — Sistema sigue los cambios durante la sesión");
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
    await probarSinPersistencia(browser, url);
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
