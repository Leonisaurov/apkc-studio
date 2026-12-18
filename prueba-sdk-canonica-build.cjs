// Uso: CHROME=/usr/bin/chromium APKC_WASM=/ruta/apkc.wasm WASM_EXEC=/ruta/wasm_exec.js \
//      GOOGLE_JAR_34=/ruta/platforms/android-34/android.jar \
//      node prueba-sdk-canonica-build.cjs /ruta/sitio-empaquetado
// Verifica el carril A2.3-c en Chromium real: importar Google API 34 a la ruta canónica sin
// alias legacy, seleccionarlo con su identidad descriptor/proveedor/revisión, compilar y firmar
// un APK debug con apkc.wasm desde esa única copia, conservar manifiesto/min/target, y rechazar
// bytes alternos (Google 35 o bytes corruptos) sin recompilar.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");

const PREFIJO = "/apkc-studio/";
const RUTA_CANONICA_34 = "/sdk/catalogo/google/api-34/" +
  "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad.jar";
const SHA_GOOGLE_34 = "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad";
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

async function manifiestoActual(pagina) {
  return pagina.evaluate(async () =>
    (await import("./pestana.js")).hospedador.texto("/proyecto/AndroidManifest.xml"));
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

async function prepararProyecto(pagina, api) {
  await pagina.locator("#api-version").selectOption(api);
  await pagina.locator("#crear-proyecto").click();
  await pagina.waitForFunction(() =>
    location.hash === "#pestana" && estadoPestana.ruta?.endsWith("/AndroidManifest.xml") &&
    !document.getElementById("codigo").readOnly);
}

async function esperarEstado(pagina, patron, timeout = 180000) {
  await pagina.waitForFunction((texto) => {
    const estado = document.getElementById("estado-pestana")?.textContent || "";
    const codigo = document.getElementById("ultimo-codigo")?.textContent || "";
    const consola = document.getElementById("consola-pestana")?.textContent || "";
    const re = new RegExp(texto);
    return re.test(estado) || re.test(codigo) || re.test(consola);
  }, patron.toString().slice(1, -1), { timeout });
}

async function main() {
  assert.ok(process.argv[2], "Indica el directorio del sitio empaquetado");
  const dist = await fsp.realpath(process.argv[2]);
  const jarGoogle = process.env.GOOGLE_JAR_34 ||
    "/home/leonisauro/opt/android-sdk/platforms/android-34/android.jar";
  const jarGoogle35 = process.env.GOOGLE_JAR_35 ||
    "/home/leonisauro/opt/android-sdk/platforms/android-35/android.jar";
  const jarGoogle35Existe = fs.existsSync(jarGoogle35);
  try { await fsp.access(jarGoogle); }
  catch {
    console.log("SDK_CANONICA_BUILD_SKIP — sin JAR de Google API 34 (" + jarGoogle + ")");
    return;
  }
  const wasmEnv = process.env.APKC_WASM || "";
  const wasmExecEnv = process.env.WASM_EXEC || "";
  const wasmDist = path.join(dist, "apkc.wasm");
  const wasmExecDist = path.join(dist, "wasm_exec.js");
  const wasmPath = fs.existsSync(wasmEnv) ? wasmEnv : (fs.existsSync(wasmDist) ? wasmDist : null);
  const wasmExecPath = fs.existsSync(wasmExecEnv) ? wasmExecEnv :
    (fs.existsSync(wasmExecDist) ? wasmExecDist : null);
  if (!wasmPath || !wasmExecPath) {
    console.log("SDK_CANONICA_BUILD_SKIP — faltan apkc.wasm/wasm_exec.js (APKC_WASM/WASM_EXEC o sitio)");
    return;
  }
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method !== "GET" || !url.pathname.startsWith(PREFIJO)) {
      return res.writeHead(404).end();
    }
    const rel = url.pathname.slice(PREFIJO.length);
    let archivo;
    if (rel === "apkc.wasm") archivo = wasmPath;
    else if (rel === "wasm_exec.js") archivo = wasmExecPath;
    else if (rel === "__google35.jar" && jarGoogle35Existe) archivo = jarGoogle35;
    else archivo = path.resolve(dist, rel || "index.html");
    try {
      const bytes = await fsp.readFile(archivo);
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
    const contexto = await browser.newContext({
      viewport: { width: 1366, height: 900 }, locale: "es-MX",
    });
    try {
      const { pagina, errores, externas } = await abrirPagina(contexto, url);
      await prepararProyecto(pagina, "34");
      const manifiestoAntes = await manifiestoActual(pagina);
      const attrsAntes = atributosSdk(manifiestoAntes);

      // Importar Google API 34 por el gestor: escribe solo la ruta canónica (sin alias legacy).
      await pagina.evaluate(async () => {
        (await import("./pestana.js")).mostrarPanel("compilar");
      });
      if (!(await pagina.locator("#detalle-sdk").evaluate((el) => el.open))) {
        await pagina.locator("#detalle-sdk > summary").click();
      }
      await pagina.locator("#abrir-gestor-sdk").click();
      await pagina.waitForFunction(() =>
        document.getElementById("gestor-sdk-dialogo")?.open === true &&
        document.querySelectorAll("#gestor-sdk-lista .gestor-sdk-api").length === 9);
      const acuse = pagina.locator("#gestor-sdk-consentimiento-google");
      await acuse.check();
      const google34 = pagina.locator('#gestor-sdk-lista [data-descriptor="google-34"]');
      await pagina.waitForFunction(() =>
        document.querySelector('#gestor-sdk-lista [data-descriptor="google-34"]')
          ?.dataset.accion === "descargar-oficial-e-importar");
      const chooserPromise = pagina.waitForEvent("filechooser");
      await google34.locator("button.gs-importar").click();
      const chooser = await chooserPromise;
      await chooser.setFiles(jarGoogle);
      await pagina.waitForFunction(() => {
        const estado = document.getElementById("gestor-sdk-estado")?.textContent || "";
        const opcion = document.querySelector('#gestor-sdk-lista [data-descriptor="google-34"]');
        return /guardado en su ruta canónica/.test(estado) &&
          opcion?.dataset.estado === "canonica";
      }, null, { timeout: 90000 });
      const trasImportar = await pagina.evaluate(async (ruta) => {
        const m = await import("./pestana.js");
        const leido = await m.hospedador.leer(ruta);
        const legacy = await m.hospedador.leer("/sdk/android.jar");
        return {
          canonicaBytes: leido?.bytes?.length || 0,
          legacyBytes: legacy?.bytes?.length || 0,
        };
      }, RUTA_CANONICA_34);
      assert.equal(trasImportar.canonicaBytes, 26361808);
      assert.equal(trasImportar.legacyBytes, 0, "no se creó copia legacy");

      // Seleccionar el descriptor exacto google-34 desde el botón del gestor.
      const botonUsar = google34.locator("button.gs-usar");
      await botonUsar.click();
      await pagina.waitForFunction(() => {
        const texto = document.getElementById("gestor-sdk-estado")?.textContent || "";
        return /SDK google-34 seleccionado/.test(texto) && /ruta canónica/.test(texto) &&
          document.getElementById("api-version")?.value === "34";
      }, null, { timeout: 90000 });
      const seleccion = await pagina.evaluate(async () => {
        const m = await import("./pestana.js");
        const s = await m.leerSeleccionSdkProyecto("/proyecto");
        return s ? {
          descriptorId: s.descriptorId, proveedor: s.proveedor, revision: s.revision,
          compileSdk: s.compileSdk, minSdk: s.minSdk, targetSdk: s.targetSdk,
          sha256: s.sha256, rutaCanonica: s.rutaCanonica,
        } : null;
      });
      assert.equal(seleccion?.descriptorId, "google-34");
      assert.equal(seleccion?.proveedor, "google");
      assert.equal(seleccion?.compileSdk, 34);
      assert.equal(seleccion?.sha256, SHA_GOOGLE_34);
      assert.equal(seleccion?.rutaCanonica, RUTA_CANONICA_34);
      assert.equal(seleccion?.minSdk, Number(attrsAntes.min));
      assert.equal(seleccion?.targetSdk, Number(attrsAntes.target));
      assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), attrsAntes,
        "seleccionar el JAR no cambia minSdk/targetSdk");
      await pagina.locator("#gestor-sdk-cerrar").click();
      await pagina.waitForFunction(() => !document.getElementById("gestor-sdk-dialogo").open);

      // Cambiar el selector a otra API y recargar debe restaurar la API e identidad persistidas
      // del proyecto (google-34 canónico), no adoptar otro JAR por la API del selector.
      await pagina.evaluate(() => {
        const selector = document.getElementById("api-version");
        selector.value = "27";
        selector.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await pagina.waitForFunction(() => document.getElementById("api-version")?.value === "27");
      await pagina.reload({ waitUntil: "domcontentloaded" });
      await pagina.waitForFunction(() =>
        crossOriginIsolated && navigator.serviceWorker.controller &&
        document.getElementById("api-version")?.value === "34" &&
        /ruta canónica/.test(document.getElementById("estado-jar")?.textContent || ""),
      null, { timeout: 60000 });
      const trasRecarga = await pagina.evaluate(async () => {
        const m = await import("./pestana.js");
        const s = await m.leerSeleccionSdkProyecto("/proyecto");
        return s && { descriptorId: s.descriptorId, proveedor: s.proveedor,
          compileSdk: s.compileSdk, minSdk: s.minSdk, targetSdk: s.targetSdk };
      });
      assert.deepEqual(trasRecarga, seleccion && {
        descriptorId: seleccion.descriptorId, proveedor: seleccion.proveedor,
        compileSdk: seleccion.compileSdk, minSdk: seleccion.minSdk,
        targetSdk: seleccion.targetSdk,
      });
      assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), attrsAntes,
        "recargar conserva el manifiesto y la identidad SDK del proyecto");

      // Compilar debug en la pestaña desde la entrada solo canónica.
      await pagina.evaluate(async () => {
        (await import("./pestana.js")).mostrarPanel("compilar");
      });
      await pagina.locator("#compilar-debug").click();
      await pagina.waitForFunction(() => {
        const codigo = document.getElementById("ultimo-codigo")?.textContent || "";
        const descarga = document.getElementById("descargar-apk-compilada");
        return /^0$/.test(codigo) && descarga && descarga.hidden === false;
      }, null, { timeout: 180000 });
      const estadoCompilacion = await pagina.evaluate(() => ({
        codigo: document.getElementById("ultimo-codigo")?.textContent || "",
        verificacion: document.getElementById("estado-verificacion")?.textContent || "",
        estado: document.getElementById("estado-pestana")?.textContent || "",
      }));
      assert.equal(estadoCompilacion.codigo, "0");
      assert.match(estadoCompilacion.verificacion, /v1 \(JAR signing\): ok/);
      assert.match(estadoCompilacion.verificacion, /v2 \(APK Signature Scheme v2\): ok/);

      const salida = await pagina.evaluate(async (ruta) => {
        const m = await import("./pestana.js");
        const apk = await m.hospedador.bytes("/proyecto/build/app.apk");
        if (!apk || !apk.length) return null;
        let bin = "";
        const trozo = 0x8000;
        for (let i = 0; i < apk.length; i += trozo) {
          bin += String.fromCharCode(...apk.subarray(i, i + trozo));
        }
        const leido = await m.hospedador.leer(ruta);
        const legacy = await m.hospedador.leer("/sdk/android.jar");
        const s = await m.leerSeleccionSdkProyecto("/proyecto");
        return {
          bytes: apk.length, base64: btoa(bin),
          canonicaBytes: leido?.bytes?.length || 0,
          legacyBytes: legacy?.bytes?.length || 0,
          seleccion: s && { descriptorId: s.descriptorId, compileSdk: s.compileSdk,
            minSdk: s.minSdk, targetSdk: s.targetSdk },
        };
      }, RUTA_CANONICA_34);
      assert.ok(salida?.bytes > 1000, "el build produjo build/app.apk");
      assert.equal(salida.canonicaBytes, 26361808);
      assert.equal(salida.legacyBytes, 0, "compilar no requirió ni creó alias legacy");
      assert.deepEqual(salida.seleccion, {
        descriptorId: "google-34", compileSdk: 34,
        minSdk: seleccion.minSdk, targetSdk: seleccion.targetSdk,
      });
      assert.deepEqual(atributosSdk(await manifiestoActual(pagina)), attrsAntes);

      const dirEvidencia = process.env.SDK_CANONICA_OUT ||
        path.join(os.homedir(), ".cache/apkc-web/evidence/a23c");
      await fsp.mkdir(dirEvidencia, { recursive: true });
      const apkPath = path.join(dirEvidencia, "canonica-debug.apk");
      const apkBytes = Buffer.from(salida.base64, "base64");
      await fsp.writeFile(apkPath, apkBytes);
      const apksigner = process.env.APKSIGNER ||
        ["/home/leonisauro/opt/android-sdk/build-tools/34.0.0/apksigner",
          "/home/leonisauro/opt/android-sdk/build-tools/35.0.0/apksigner",
          "/home/leonisauro/Android/build-tools/34.9.0/apksigner"]
          .find((p) => fs.existsSync(p));
      if (apksigner) {
        const v = spawnSync(apksigner, [
          "verify", "--verbose", "--min-sdk-version", "21", apkPath,
        ], { encoding: "utf8" });
        assert.equal(v.status, 0, "apksigner rechaza el APK: " + (v.stderr || v.stdout));
        assert.match(v.stdout, /v1 scheme \(JAR signing\): true/);
        assert.match(v.stdout, /v2 scheme \(APK Signature Scheme v2\): true/);
      } else {
        console.log("SDK_CANONICA_BUILD_APKSIGNER_SKIP — apksigner no localizado; solo verificación de la página");
      }

      // Bytes alternos en la ruta canónica: un Google 35 válido o bytes corruptos deben rechazarse
      // antes de recompilar y sin tocar la selección persistida.
      await pagina.evaluate(async ({ ruta, usarAlt }) => {
        const m = await import("./pestana.js");
        let bytes;
        if (usarAlt) {
          const r = await fetch("./__google35.jar");
          if (!r.ok) throw new Error("no se pudo leer el JAR alterno de prueba");
          bytes = new Uint8Array(await r.arrayBuffer());
        } else {
          bytes = new Uint8Array([1, 2, 3]);
        }
        const res = await m.hospedador.escribir(ruta, bytes);
        if (res?.tipo === "error") throw new Error(res.error);
      }, { ruta: RUTA_CANONICA_34, usarAlt: jarGoogle35Existe });
      const resultadoMalo = await pagina.evaluate(async () => {
        const m = await import("./pestana.js");
        return m.compilarDebug();
      });
      assert.equal(resultadoMalo, null, "no se compila con bytes alternos en la ruta canónica");
      const trasMalo = await pagina.evaluate(async (ruta) => {
        const m = await import("./pestana.js");
        const apk = await m.hospedador.bytes("/proyecto/build/app.apk");
        const s = await m.leerSeleccionSdkProyecto("/proyecto");
        return {
          codigo: document.getElementById("ultimo-codigo")?.textContent || "",
          estadoJar: document.getElementById("estado-jar")?.textContent || "",
          apkBytes: apk?.length || 0,
          seleccion: s && { descriptorId: s.descriptorId, proveedor: s.proveedor },
        };
      }, RUTA_CANONICA_34);
      assert.equal(trasMalo.codigo, "no compilé");
      assert.match(trasMalo.estadoJar, /falta el JAR verificado de google-34/);
      assert.match(trasMalo.estadoJar, /no se sustituye por otro proveedor/);
      assert.equal(trasMalo.apkBytes, salida.bytes, "el APK anterior no se reemplazó");
      assert.deepEqual(trasMalo.seleccion,
        { descriptorId: "google-34", proveedor: "google" });
      assert.deepEqual(errores, []);
      assert.deepEqual(externas, []);
      console.log("SDK_CANONICA_BUILD_OK — APK debug de " + salida.bytes +
        " bytes desde ruta canónica sin alias legacy, minSdk=" + seleccion.minSdk +
        " targetSdk=" + seleccion.targetSdk + ", alternativa rechazada" +
        (jarGoogle35Existe ? " (Google 35 real)" : " (bytes corruptos)"));
    } finally {
      await contexto.close();
    }
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
