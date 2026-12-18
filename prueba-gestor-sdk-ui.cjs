// Uso: CHROME=/ruta/binario node prueba-gestor-sdk-ui.cjs /ruta/sitio-empaquetado
// Interfaz del gestor SDK (A2.3-b): estados por API/proveedor, consentimiento Google explícito,
// importación propia sin descargas inventadas, teclado, móvil y manifiesto intacto.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const PREFIJO = "/apkc-studio/";
const tipos = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json", ".png": "image/png",
};

function atributosSdk(manifiesto) {
  const min = /android:minSdkVersion="(\d+)"/.exec(manifiesto)?.[1] || null;
  const target = /android:targetSdkVersion="(\d+)"/.exec(manifiesto)?.[1] || null;
  return { min, target };
}

async function abrirPagina(contexto, url) {
  const pagina = await contexto.newPage();
  const errores = [], externas = [];
  pagina.on("pageerror", (e) => errores.push(e.message));
  pagina.on("dialog", (d) => d.accept());
  await contexto.route("**/*", (r) => {
    if (r.request().url().startsWith(url)) return r.continue();
    externas.push(r.request().url());
    return r.abort();
  });
  await pagina.goto(url);
  await pagina.waitForFunction(() =>
    crossOriginIsolated && navigator.serviceWorker.controller &&
    document.body.dataset.vista === "crear");
  return { pagina, errores, externas };
}

async function prepararProyecto(pagina, api = "33") {
  await pagina.locator("#api-version").selectOption(api);
  await pagina.locator("#crear-proyecto").click();
  await pagina.waitForFunction(() =>
    location.hash === "#pestana" && estadoPestana.ruta?.endsWith("/AndroidManifest.xml") &&
    !document.getElementById("codigo").readOnly);
}

async function abrirGestor(pagina, boton = "#abrir-gestor-sdk") {
  await pagina.evaluate(async () => {
    (await import("./pestana.js")).mostrarPanel("compilar");
  });
  const detalle = pagina.locator("#detalle-sdk");
  if (!(await detalle.evaluate((el) => el.open))) {
    await pagina.locator("#detalle-sdk > summary").click();
  }
  await pagina.locator(boton).click();
  await pagina.waitForFunction(() => {
    const dialogo = document.getElementById("gestor-sdk-dialogo");
    const estado = document.getElementById("gestor-sdk-estado");
    return dialogo?.open === true &&
      document.querySelectorAll("#gestor-sdk-lista .gestor-sdk-api").length === 9 &&
      /Inventario (leído|actualizado)/.test(estado?.textContent || "");
  });
}

async function manifiestoActual(pagina) {
  return pagina.evaluate(async () =>
    (await import("./pestana.js")).hospedador.texto("/proyecto/AndroidManifest.xml"));
}

async function probarEscritorio(browser, url) {
  const contexto = await browser.newContext({
    viewport: { width: 1366, height: 900 }, locale: "es-MX",
  });
  try {
    const { pagina, errores, externas } = await abrirPagina(contexto, url);
    await prepararProyecto(pagina, "33");
    const antes = await manifiestoActual(pagina);
    assert.ok(atributosSdk(antes).min && atributosSdk(antes).target);

    await pagina.locator("#abrir-gestor-sdk").focus();
    await abrirGestor(pagina);

    const dialogo = pagina.locator("#gestor-sdk-dialogo");
    assert.equal(await pagina.getByRole("dialog", { name: "Gestor SDK" }).isVisible(), true);
    assert.equal(await pagina.evaluate(() => document.activeElement.id), "gestor-sdk-titulo");
    assert.deepEqual(await pagina.locator("#gestor-sdk-lista .gestor-sdk-api")
      .evaluateAll((xs) => xs.map((x) => x.dataset.api)),
    ["27", "28", "29", "30", "31", "32", "33", "34", "35"]);
    assert.equal(await pagina.locator('#gestor-sdk-lista [data-api="27"] .gestor-sdk-opcion').count(), 2);
    assert.equal(await pagina.locator('#gestor-sdk-lista [data-api="34"] .gestor-sdk-opcion').count(), 2);
    assert.equal(await pagina.locator('#gestor-sdk-lista [data-api="35"] .gestor-sdk-opcion').count(), 1);
    assert.equal(await pagina.locator('#gestor-sdk-lista [data-api="35"] [data-proveedor="apkc"]').count(), 0);

    // Estado inicial real de OPFS limpio: ausente y honesto.
    assert.equal(await pagina.locator("#gestor-sdk-lista .gestor-sdk-opcion")
      .evaluateAll((xs) => xs.every((x) => x.dataset.estado === "ausente")), true);
    const apkc27 = pagina.locator('#gestor-sdk-lista [data-descriptor="apkc-27"]');
    assert.match(await apkc27.textContent(), /Cobertura parcial/);
    assert.match(await apkc27.textContent(), /parcial/);
    assert.match(await apkc27.textContent(), /Licencia:/);
    assert.match(await apkc27.textContent(), /SHA-256:/);
    assert.match(await apkc27.textContent(), /No hay descarga automática/);
    assert.equal(await apkc27.locator("a.gs-descargar").count(), 0);
    assert.equal(await apkc27.locator("button.gs-importar").count(), 1);
    assert.match(await apkc27.locator("a.gs-guia").getAttribute("href"), /d6b7162b/);
    const apkc34 = pagina.locator('#gestor-sdk-lista [data-descriptor="apkc-34"]');
    assert.equal(await apkc34.locator("a.gs-guia").count(), 0,
      "sin guía oficial inventada para API 34");
    assert.equal(await apkc34.locator("button.gs-importar").count(), 1);
    const google34 = pagina.locator('#gestor-sdk-lista [data-descriptor="google-34"]');
    assert.match(await google34.textContent(), /Cobertura oficial/);
    assert.equal(await google34.getAttribute("data-accion"), "pedir-consentimiento-google");
    assert.equal(await pagina.locator("#gestor-sdk-lista a.gs-descargar").count(), 0,
      "sin enlace accionable a Google antes del consentimiento");
    assert.equal(await pagina.locator("#gestor-sdk-consentimiento-google").isChecked(), false);

    // Teclado: el foco no sale del diálogo modal y Escape cierra devolviendo el foco.
    for (let i = 0; i < 8; i++) {
      await pagina.keyboard.press("Tab");
      assert.equal(await pagina.evaluate(() =>
        !!document.activeElement.closest?.("#gestor-sdk-dialogo")), true);
    }
    await pagina.keyboard.press("Escape");
    await pagina.waitForFunction(() => !document.getElementById("gestor-sdk-dialogo").open);
    assert.equal(await pagina.evaluate(() => document.activeElement.id), "abrir-gestor-sdk");
    assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), atributosSdk(antes),
      "abrir y cerrar no cambia minSdk/targetSdk");

    // Reabrir, inventariar un archivo inválido real y refrescar estados.
    await abrirGestor(pagina);
    await pagina.evaluate(async () => {
      const m = await import("./pestana.js");
      const r = await m.hospedador.escribir("/sdk/android-27.jar", new Uint8Array([1, 2, 3]));
      if (r?.tipo === "error") throw new Error(r.error);
    });
    await pagina.locator("#gestor-sdk-refrescar").click();
    await pagina.waitForFunction(() => {
      const estado = document.getElementById("gestor-sdk-estado")?.textContent || "";
      return /Inventario actualizado/.test(estado) &&
        [...document.querySelectorAll('#gestor-sdk-lista [data-api="27"] .gestor-sdk-opcion')]
          .every((el) => el.dataset.estado === "invalida");
    });
    assert.match(await pagina.locator('#gestor-sdk-lista [data-api="27"] .gestor-sdk-opcion')
      .first().textContent(), /Archivo inválido/);
    assert.equal(await pagina.locator('#gestor-sdk-lista [data-api="27"] .gs-usar').count(), 0);
    await pagina.evaluate(async () => {
      const m = await import("./pestana.js");
      await m.hospedador.limpiar("/sdk/android-27.jar");
    });
    await pagina.locator("#gestor-sdk-refrescar").click();
    await pagina.waitForFunction(() => {
      const estado = document.getElementById("gestor-sdk-estado")?.textContent || "";
      return /Inventario actualizado/.test(estado) &&
        [...document.querySelectorAll('#gestor-sdk-lista [data-api="27"] .gestor-sdk-opcion')]
          .every((el) => el.dataset.estado === "ausente");
    });

    // Consentimiento explícito de Google: habilita enlace oficial e importación validada.
    const consentimiento = pagina.locator("#gestor-sdk-consentimiento-google");
    await consentimiento.focus();
    await pagina.keyboard.press("Space");
    assert.equal(await consentimiento.isChecked(), true);
    await pagina.waitForFunction(() =>
      document.querySelector('#gestor-sdk-lista [data-descriptor="google-34"]')
        ?.dataset.accion === "descargar-oficial-e-importar");
    const google34Consentido = pagina.locator('#gestor-sdk-lista [data-descriptor="google-34"]');
    const enlace = google34Consentido.locator("a.gs-descargar");
    assert.equal(await enlace.getAttribute("href"),
      "https://dl.google.com/android/repository/platform-34-ext7_r03.zip");
    assert.match(await enlace.textContent(), /paquete oficial de Google/);
    assert.equal(await google34Consentido.locator("button.gs-importar").count(), 1);
    assert.deepEqual(externas, [], "marcar consentimiento no hace peticiones externas");

    // Importar un archivo inválido por el botón APKC: error visible y manifiesto intacto.
    const chooserPromise = pagina.waitForEvent("filechooser");
    await pagina.locator('#gestor-sdk-lista [data-descriptor="apkc-34"] button.gs-importar').click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: "no-es-un-jar.jar", mimeType: "application/java-archive", buffer: Buffer.from("no"),
    });
    await pagina.waitForFunction(() =>
      /No se pudo importar el JAR/.test(document.getElementById("gestor-sdk-estado")?.textContent || ""));
    assert.match(await pagina.locator("#gestor-sdk-estado").textContent(), /No se pudo importar el JAR/);
    assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), atributosSdk(antes),
      "importar un archivo inválido no reescribe minSdk/targetSdk");

    // Importación por proveedor/revisión: coincidencia exacta de descriptor, ruta canónica
    // bajo candado y alias legacy ajeno intacto. Requiere el JAR real de Google API 34.
    const jarGoogle = process.env.GOOGLE_JAR_34 ||
      "/home/leonisauro/opt/android-sdk/platforms/android-34/android.jar";
    let hayJarGoogle = true;
    try { await fs.access(jarGoogle); } catch { hayJarGoogle = false; }
    if (!hayJarGoogle) {
      console.log("GESTOR_SDK_UI_IMPORT_SKIP — sin JAR de Google API 34 (" + jarGoogle + ")");
    } else {
      const sello = [0x50, 0x4b, 3, 4, 9, 9, 9];
      await pagina.evaluate(async (bytes) => {
        const m = await import("./pestana.js");
        const r = await m.hospedador.escribir("/sdk/android.jar", new Uint8Array(bytes));
        if (r?.tipo === "error") throw new Error(r.error);
      }, sello);
      await pagina.locator("#gestor-sdk-refrescar").click();
      await pagina.waitForFunction(() =>
        /Inventario actualizado/.test(
          document.getElementById("gestor-sdk-estado")?.textContent || ""));

      assert.equal(await pagina.locator('#gestor-sdk-lista [data-descriptor="google-34"]')
        .count(), 1, "la opción Google 34 sigue presente aun con alias legacy ajeno inválido");

      // Elegir APKC API 34 e intentar importar el JAR verificado de Google API 34: rechazo
      // antes de escribir nada.
      const chooserMal = pagina.waitForEvent("filechooser");
      await pagina.locator('#gestor-sdk-lista [data-descriptor="apkc-34"] button.gs-importar')
        .click();
      const selectorMal = await chooserMal;
      await selectorMal.setFiles(jarGoogle);
      await pagina.waitForFunction(() => {
        const texto = document.getElementById("gestor-sdk-estado")?.textContent || "";
        return /No se pudo importar el JAR/.test(texto) &&
          /no coincide con el proveedor/.test(texto);
      });
      assert.match(await pagina.locator("#gestor-sdk-estado").textContent(),
        /no coincide con el proveedor/);
      const trasRechazo = await pagina.evaluate(async (bytesEsperados) => {
        const m = await import("./pestana.js");
        const arbol = await m.hospedador.arbol();
        const canonicos = (arbol.nodos || []).filter((n) => n.ruta.startsWith("/sdk/catalogo/"));
        const legado = await m.hospedador.leer("/sdk/android.jar");
        return {
          canonicos: canonicos.map((n) => n.ruta),
          legado: legado?.bytes ? [...legado.bytes] : null,
          coincideSello: !!legado?.bytes &&
            legado.bytes.length === bytesEsperados.length &&
            bytesEsperados.every((b, i) => legado.bytes[i] === b),
        };
      }, sello);
      assert.deepEqual(trasRechazo.canonicos, [], "el proveedor equivocado no escribe canonical");
      assert.equal(trasRechazo.coincideSello, true, "el alias legacy ajeno queda intacto");
      assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), atributosSdk(antes),
        "el rechazo no cambia minSdk/targetSdk");
      assert.equal(await pagina.locator("#api-version").inputValue(), "33");

      // Importar el JAR correcto de Google API 34: escribe su ruta canónica verificada, sin
      // tocar el alias legacy ajeno ni cambiar API/manifiesto.
      const chooserBien = pagina.waitForEvent("filechooser");
      await pagina.locator('#gestor-sdk-lista [data-descriptor="google-34"] button.gs-importar')
        .click();
      const selectorBien = await chooserBien;
      await selectorBien.setFiles(jarGoogle);
      await pagina.waitForFunction(() => {
        const estado = document.getElementById("gestor-sdk-estado")?.textContent || "";
        const opcion = document.querySelector('#gestor-sdk-lista [data-descriptor="google-34"]');
        return /guardado en su ruta canónica/.test(estado) &&
          opcion?.dataset.estado === "canonica";
      }, null, { timeout: 60000 });
      const trasImportar = await pagina.evaluate(async () => {
        const m = await import("./pestana.js");
        const ruta = "/sdk/catalogo/google/api-34/" +
          "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad.jar";
        const leido = await m.hospedador.leer(ruta);
        if (!leido?.bytes) return { existe: false };
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", leido.bytes));
        const sha = [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
        const legado = await m.hospedador.leer("/sdk/android.jar");
        const arbol = await m.hospedador.arbol();
        return {
          existe: true,
          bytes: leido.bytes.length,
          sha,
          legado: legado?.bytes ? [...legado.bytes] : null,
          canonicos: (arbol.nodos || []).filter((n) =>
            !n.dir && n.ruta.startsWith("/sdk/catalogo/")).map((n) => n.ruta),
        };
      });
      assert.equal(trasImportar.existe, true, "el JAR correcto queda en su ruta canónica");
      assert.equal(trasImportar.bytes, 26361808);
      assert.equal(trasImportar.sha,
        "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");
      assert.deepEqual(trasImportar.canonicos, [
        "/sdk/catalogo/google/api-34/" +
        "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad.jar",
      ]);
      assert.deepEqual(trasImportar.legado, sello, "el alias legacy ajeno sigue intacto");
      assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), atributosSdk(antes),
        "importar el JAR correcto no reescribe minSdk/targetSdk");
      assert.equal(await pagina.locator("#api-version").inputValue(), "33",
        "importar no cambia la API elegida del proyecto");
      const googleCanonico = pagina.locator(
        '#gestor-sdk-lista [data-descriptor="google-34"]');
      assert.equal(await googleCanonico.getAttribute("data-estado"), "canonica");
      assert.equal(await googleCanonico.getAttribute("data-alias-legacy"), "ausente");
      assert.match(await googleCanonico.locator(".gestor-sdk-badge").textContent(),
        /Instalado \(canónica\)/);
      assert.match(await googleCanonico.textContent(), /El JAR verificado ya está en su ruta canónica/);
      const botonCanonico = googleCanonico.locator("button.gs-usar");
      assert.equal(await botonCanonico.count(), 1,
        "la copia canónica se puede seleccionar para compilar sin alias legacy");
      assert.match(await botonCanonico.textContent(), /desde su ruta canónica/);
      await botonCanonico.click();
      await pagina.waitForFunction(() => {
        const texto = document.getElementById("gestor-sdk-estado")?.textContent || "";
        return /SDK google-34 seleccionado/.test(texto) && /ruta canónica/.test(texto) &&
          document.getElementById("api-version")?.value === "34";
      });
      const seleccionGuardada = await pagina.evaluate(async () => {
        const m = await import("./pestana.js");
        const s = await m.leerSeleccionSdkProyecto("/proyecto");
        return s ? {
          descriptorId: s.descriptorId, proveedor: s.proveedor, revision: s.revision,
          compileSdk: s.compileSdk, minSdk: s.minSdk, targetSdk: s.targetSdk,
          sha256: s.sha256, rutaCanonica: s.rutaCanonica,
        } : null;
      });
      assert.equal(seleccionGuardada?.descriptorId, "google-34");
      assert.equal(seleccionGuardada?.proveedor, "google");
      assert.equal(seleccionGuardada?.compileSdk, 34);
      assert.equal(seleccionGuardada?.minSdk, Number(atributosSdk(antes).min));
      assert.equal(seleccionGuardada?.targetSdk, Number(atributosSdk(antes).target));
      assert.equal(seleccionGuardada?.sha256,
        "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");
      assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), atributosSdk(antes),
        "seleccionar el JAR canónico no reescribe minSdk/targetSdk");
    }

    await pagina.locator("#gestor-sdk-cerrar").click();
    await pagina.waitForFunction(() => !document.getElementById("gestor-sdk-dialogo").open);
    assert.equal(await pagina.locator("#api-version").inputValue(), hayJarGoogle ? "34" : "33");
    assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), atributosSdk(antes));

    // El diálogo clásico y su nuevo acceso al gestor siguen funcionando.
    if (!(await pagina.locator("#detalle-sdk").evaluate((el) => el.open))) {
      await pagina.locator("#detalle-sdk > summary").click();
    }
    await pagina.locator("#abrir-dialogo-sdk").click();
    await pagina.waitForFunction(() => document.getElementById("dialogo-sdk").open);
    await pagina.locator("#sdk-abrir-gestor").click();
    await pagina.waitForFunction(() =>
      document.getElementById("gestor-sdk-dialogo").open &&
      !document.getElementById("dialogo-sdk").open);
    await pagina.locator("#gestor-sdk-cerrar").click();
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log("GESTOR_SDK_UI_ESCRITORIO_OK — estados, consentimiento, importación, teclado y manifiesto intacto");
  } finally {
    await contexto.close();
  }
}

async function probarMovil(browser, url) {
  const contexto = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    locale: "es-MX",
  });
  try {
    const { pagina, errores, externas } = await abrirPagina(contexto, url);
    await prepararProyecto(pagina, "34");
    const antes = await manifiestoActual(pagina);
    await abrirGestor(pagina);
    const dialogo = pagina.locator("#gestor-sdk-dialogo");
    const caja = await dialogo.boundingBox();
    assert.ok(caja.x >= 0 && caja.y >= 0 && caja.x + caja.width <= 391 &&
      caja.y + caja.height <= 845, "el diálogo cabe en el viewport móvil: " + JSON.stringify(caja));
    assert.equal(await dialogo.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true,
      "sin desbordamiento horizontal dentro del gestor");
    assert.equal(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true);
    const acuse = pagina.locator(".gestor-sdk-acuse");
    assert.ok((await acuse.boundingBox()).height >= 44, "acuse táctil de al menos 44px");
    const botonImportar = pagina.locator('#gestor-sdk-lista [data-descriptor="apkc-34"] button.gs-importar');
    assert.ok((await botonImportar.boundingBox()).height >= 44,
      "botón de importar táctil de al menos 44px");
    await pagina.locator('#gestor-sdk-lista [data-api="35"]').scrollIntoViewIfNeeded();
    assert.equal(await pagina.locator('#gestor-sdk-lista [data-api="35"]').isVisible(), true);
    if (process.env.GESTOR_SDK_UI_CAPTURE_DIR) {
      await fs.mkdir(process.env.GESTOR_SDK_UI_CAPTURE_DIR, { recursive: true });
      await pagina.screenshot({
        path: path.join(process.env.GESTOR_SDK_UI_CAPTURE_DIR, "gestor-sdk-390.png"),
      });
    }
    await pagina.locator("#gestor-sdk-cerrar").tap();
    await pagina.waitForFunction(() => !document.getElementById("gestor-sdk-dialogo").open);
    assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), atributosSdk(antes),
      "vista móvil no reescribe minSdk/targetSdk");
    assert.deepEqual(errores, []);
    assert.deepEqual(externas, []);
    console.log("GESTOR_SDK_UI_MOVIL_OK 390 — sin overflow, táctil >=44px, API 35 visible y manifiesto intacto");
  } finally {
    await contexto.close();
  }
}

async function main() {
  assert.ok(process.argv[2], "Indica el directorio del sitio empaquetado");
  const dist = await fs.realpath(process.argv[2]);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method !== "GET" || !url.pathname.startsWith(PREFIJO)) {
      return res.writeHead(404).end();
    }
    const archivo = path.resolve(dist, url.pathname.slice(PREFIJO.length) || "index.html");
    if (!archivo.startsWith(dist + path.sep)) return res.writeHead(404).end();
    try {
      const bytes = await fs.readFile(archivo);
      res.writeHead(200, {
        "Content-Type": tipos[path.extname(archivo)] || "application/octet-stream",
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      });
      res.end(bytes);
    } catch (e) {
      res.writeHead(e.code === "ENOENT" ? 404 : 500).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}${PREFIJO}`;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
    await probarEscritorio(browser, url);
    await probarMovil(browser, url);
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
