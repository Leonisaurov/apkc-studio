const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile, realpath } = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const { extname, resolve, sep } = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const dist = await realpath(process.argv[2]);
  const prefijo = "/apkc-studio/";
  const mime = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript",
    ".xml":"application/xml", ".css":"text/css", ".json":"application/json", ".wasm":"application/wasm" };
  const servidor = createServer(async (req, res) => {
    const ruta = new URL(req.url, "http://127.0.0.1").pathname;
    if (!ruta.startsWith(prefijo)) return res.writeHead(404).end();
    const local = resolve(dist, ruta.slice(prefijo.length) || "index.html");
    if (!local.startsWith(dist+sep)) return res.writeHead(404).end();
    try {
      const bytes=await readFile(local);
      res.writeHead(200, {
        "Content-Type": mime[extname(local)] || "application/octet-stream",
        "Cross-Origin-Opener-Policy":"same-origin", "Cross-Origin-Embedder-Policy":"require-corp",
      }).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
  let navegador;
  try {
    navegador = await chromium.launch({executablePath:process.env.CHROME});
    const contexto = await navegador.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});
    const url = "http://127.0.0.1:"+servidor.address().port+prefijo;
    await contexto.route("**/*",r=>r.request().url().startsWith(url) ? r.continue() : r.abort());
    const abrir = async()=>{
      const p=await contexto.newPage();
      await p.goto(url);
      await p.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
      return p;
    };
    const pagina=await abrir();
    const errores=[];
    pagina.on("pageerror",e=>errores.push(e.message));
    await pagina.locator("#crear-proyecto").click();
    await pagina.waitForFunction(()=>window.estadoPestana.ruta?.endsWith("/AndroidManifest.xml") &&
      !document.querySelector("#codigo").readOnly);
    const codigo=pagina.locator("#codigo");
    const original=await codigo.inputValue();
    assert.match(original,/<manifest\b/);
    const borrador="<manifest>";
    await codigo.fill(borrador);
    const dlg=pagina.locator("#copias-proyecto");
    const archivo=pagina.locator("#menu-editor > summary");
    const abrirCopias=async()=>{
      await archivo.click();
      await pagina.locator("#abrir-copias-proyecto").click();
      await dlg.waitFor({state:"visible"});
      await pagina.waitForFunction(()=>document.querySelector("#copias-proyecto").getAttribute("aria-busy")==="false");
    };
    await abrirCopias();
    assert.equal(await pagina.locator("#copias-confirmar").isDisabled(),true);
    await pagina.keyboard.press("Escape");
    await dlg.waitFor({state:"hidden"});
    await pagina.waitForFunction(()=>document.activeElement === document.querySelector("#menu-editor > summary"));
    assert.equal(await codigo.inputValue(),borrador);
    await abrirCopias();
    await pagina.locator("#copias-nombre").fill("Mi copia de prueba");
    await pagina.locator("#copias-revisar").click();
    await pagina.locator("#copias-detalle").waitFor({state:"visible"});
    assert.match(await pagina.locator("#copias-detalle").textContent(),/Mi copia de prueba.*archivos/);
    await pagina.locator("#copias-confirmar").click();
    await pagina.locator("#copias-lista li").waitFor({state:"visible"});
    assert.equal(await pagina.locator("#copias-lista li").count(),1);
    const descargar=pagina.getByRole("button",{name:"Descargar ZIP de Mi copia de prueba"});
    await descargar.scrollIntoViewIfNeeded();
    const caja=await descargar.boundingBox();
    assert.ok(caja && caja.x>=0 && caja.x+caja.width<=390 && caja.height>=44);
    const [fichero]=await Promise.all([pagina.waitForEvent("download"),descargar.click()]);
    assert.match(fichero.suggestedFilename(),/\.zip$/);
    const zip=await fichero.path();
    assert.equal(execFileSync("unzip",["-p",zip,"AndroidManifest.xml"],{encoding:"utf8"}),original);
    await pagina.locator("#copias-cerrar").click();
    assert.equal(await codigo.inputValue(),borrador);
    const otra=await abrir();
    await otra.evaluate(()=>{location.hash="#pestana"});
    await otra.locator("#menu-editor > summary").click();
    await otra.locator("#abrir-copias-proyecto").click();
    await otra.getByRole("button",{name:"Descargar ZIP de Mi copia de prueba"}).waitFor({state:"visible"});
    assert.equal(await otra.locator("#copias-lista li").count(),1);
    assert.deepEqual(errores,[]);
    console.log("PASS: Archivo → Copias guardadas en móvil, Escape devuelve foco, ZIP exacto y borrador intacto");
    console.log("PASS: otra pestaña encuentra la misma copia desde la interfaz");
  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
