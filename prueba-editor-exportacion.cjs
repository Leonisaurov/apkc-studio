// Smoke de la interfaz pública, no del módulo aislado. Requiere un sitio empaquetado,
// Chromium/Playwright y unzip. Sirve exclusivamente en loopback, sin acceder a red externa.
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { execFileSync } = require("node:child_process");
const { readFile, realpath, mkdtemp, rm } = require("node:fs/promises");
const { resolve, extname, sep, join } = require("node:path");
const { tmpdir } = require("node:os");
const { chromium } = require("playwright");

(async () => {
  const dist = await realpath(process.argv[2]);
  // Opcional: JAR Google 34 autentificado por el gestor y aapt2 externo.
  assert.ok(process.argv.length === 3 || process.argv.length === 5,
    "Uso: prueba-editor-exportacion.cjs <sitio> [<android-34.jar> <aapt2>]");
  const jar = process.argv[3] && await realpath(process.argv[3]);
  const aapt2 = process.argv[4] && await realpath(process.argv[4]);
  const tmp = await mkdtemp(join(tmpdir(), "studio-editor-export-"));
  const mime = {".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript",
    ".css":"text/css", ".wasm":"application/wasm", ".json":"application/json"};
  const prefix = "/apkc-studio/";
  assert.ok((await readFile(join(dist,"apkc.wasm"))).length > 0, "APK-C WASM requerido");
  const server = createServer(async (req,res) => {
    const pathname = new URL(req.url,"http://127.0.0.1").pathname;
    if (req.method !== "GET" || !pathname.startsWith(prefix)) return res.writeHead(404).end();
    const full = resolve(dist,pathname.slice(prefix.length) || "index.html");
    if (!full.startsWith(dist+sep)) return res.writeHead(404).end();
    try {
      const bytes = await readFile(full);
      res.writeHead(200,{"Content-Type":mime[extname(full)] || "application/octet-stream",
        "Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"});
      res.end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const url="http://127.0.0.1:"+server.address().port+prefix;
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const context=await browser.newContext({acceptDownloads:true,locale:"es-MX",viewport:{width:1366,height:900}});
    await context.route("**/*",r=>r.request().url().startsWith(url) ? r.continue() : r.abort());
    const page=await context.newPage();
    const errores=[];
    page.on("pageerror",error=>errores.push(error.message));
    await page.goto(url);
    await page.waitForFunction(()=>crossOriginIsolated && navigator.serviceWorker.controller &&
      document.body.dataset.vista==="crear");
    await page.locator("#crear-proyecto").click();
    await page.waitForFunction(()=>location.hash==="#pestana" &&
      estadoPestana.ruta?.endsWith("/AndroidManifest.xml") && !document.querySelector("#codigo").readOnly);
    const codigo=page.locator("#codigo");
    const original=await codigo.inputValue();
    assert.match(original,/<manifest/);
    const leer=pagina=>pagina.evaluate(async ()=>
      (await import("./pestana.js")).hospedador.texto("/proyecto/AndroidManifest.xml"));
    const bytesAntes=await leer(page);
    const marca="\n<!-- edición de prueba: Ω / español -->";
    await codigo.press("Control+End");
    await page.keyboard.insertText(marca);
    assert.equal(await codigo.inputValue(),original+marca);
    const abrirExportar=async()=>{
      if (!(await page.locator("#menu-editor").evaluate(el=>el.open)))
        await page.locator("#menu-editor > summary").click();
      await page.locator("#exportar-proyecto").click();
    };
    let descargas=0;
    page.on("download",()=>descargas++);
    const cancelar=page.waitForEvent("dialog",{timeout:5000}).then(async d=>{
      assert.equal(d.type(),"confirm");
      await d.dismiss();
    });
    await Promise.all([cancelar,abrirExportar()]);
    assert.equal(descargas,0);
    assert.equal(await leer(page),bytesAntes,"Cancelar no escribe el borrador");
    assert.equal(await codigo.inputValue(),original+marca,"Cancelar conserva el borrador");
    const aceptar=page.waitForEvent("dialog",{timeout:5000}).then(d=>d.accept());
    const descarga=page.waitForEvent("download",{timeout:15000});
    await Promise.all([aceptar,abrirExportar()]);
    const zip=join(tmp,"proyecto.zip");
    await (await descarga).saveAs(zip);
    assert.equal(descargas,1);
    const contenido=execFileSync("unzip",["-p",zip,"AndroidManifest.xml"]);
    const disco=await leer(page);
    assert.ok(disco.endsWith(marca));
    assert.deepEqual(contenido,Buffer.from(disco,"utf8"));
    const nueva=await context.newPage();
    await nueva.goto(url);
    await nueva.waitForFunction(()=>navigator.serviceWorker.controller && window.estadoPestana);
    assert.equal(await leer(nueva),disco,"Nueva pestaña recupera el mismo manifiesto");
    if (jar) {
      await page.evaluate(async () => (await import("./pestana.js")).mostrarPanel("compilar"));
      if (!(await page.locator("#detalle-sdk").evaluate(el=>el.open))) {
        await page.locator("#detalle-sdk > summary").click();
      }
      await page.locator("#abrir-gestor-sdk").click();
      await page.locator("#gestor-sdk-consentimiento-google").check();
      const google = page.locator('#gestor-sdk-lista [data-descriptor="google-34"]');
      const mano = page.waitForEvent("filechooser");
      await google.locator("button.gs-importar").click();
      await (await mano).setFiles(jar);
      await page.waitForFunction(() => document.querySelector(
        '#gestor-sdk-lista [data-descriptor="google-34"]')?.dataset.estado==="canonica",null,{timeout:90000});
      await google.locator("button.gs-usar").click();
      await page.waitForFunction(() => /SDK google-34 seleccionado/.test(
        document.querySelector("#gestor-sdk-estado")?.textContent || ""));
      await page.locator("#gestor-sdk-cerrar").click();
      const version = "17.42-edicion-en-vivo";
      const anterior = await codigo.inputValue();
      assert.match(anterior, /<manifest\b/);
      const sinVersion = anterior.replace(/\s+android:versionName="[^"]*"/, "");
      const editado = sinVersion.replace(/<manifest\b/, '<manifest android:versionName="' + version + '"');
      await codigo.fill(editado);
      assert.equal(await codigo.inputValue(),editado);
      assert.ok(!(await leer(page)).includes(version),"La prueba requiere un cambio todavía sin guardar");
      await page.locator("#compilar-debug").click();
      await page.waitForFunction(() => /^0$/.test(document.querySelector("#ultimo-codigo")?.textContent || "") &&
        document.querySelector("#descargar-apk-compilada")?.hidden === false,null,{timeout:180000});
      assert.ok((await leer(page)).includes(version),"Compilar debió guardar el cambio");
      const bytes = await page.evaluate(async () =>
        [...await (await import("./pestana.js")).hospedador.bytes("/proyecto/build/app.apk")]);
      const apk = join(tmp,"editor-debug.apk");
      await require("node:fs/promises").writeFile(apk,Buffer.from(bytes));
      const badging = execFileSync(aapt2,["dump","badging",apk],{encoding:"utf8"});
      assert.ok(badging.split("\n").some(linea=>linea.startsWith("package:") &&
        linea.includes("versionName='" + version + "'")),"El APK debe contener el valor escrito en el editor");
      console.log("PASS: compilar desde la interfaz guarda el manifiesto y aapt2 verifica el cambio dentro del APK");
    }
    assert.deepEqual(errores,[]);
    console.log("PASS: cancelar no escribe ni descarga; aceptar exporta los bytes guardados y segunda pestaña los recupera");
  } finally {
    await browser?.close();
    await new Promise(r=>server.close(r));
    await rm(tmp,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
