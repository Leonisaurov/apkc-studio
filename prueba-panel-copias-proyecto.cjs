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
    const [consulta]=await Promise.all([
      contexto.waitForEvent("page"), pagina.getByRole("link",{name:"Ver Mi copia de prueba en otra pestaña"}).click(),
    ]);
    const verificada = p => p.getByText(/archivos? verificados?\./).waitFor({state:"visible"});
    await verificada(consulta);
    assert.equal(await consulta.locator("#contenido").textContent(), original);
    assert.equal(await consulta.evaluate(()=>window.opener), null);
    assert.equal(consulta.workers().length, 0);
    const id1 = new URL(consulta.url()).hash.slice(1);
    assert.equal(await consulta.locator("h1").textContent(), "Mi copia de prueba");

    // Una segunda foto con un archivo propio; el borrador ni siquiera sale de su pestaña.
    const comentario = "Este archivo solo está en la segunda copia";
    await pagina.evaluate(async texto=>{
      const raiz=await navigator.storage.getDirectory();
      const proyecto=await raiz.getDirectoryHandle("proyecto");
      const nota=await proyecto.getFileHandle("notas.txt",{create:true});
      const w=await nota.createWritable();
      await w.write(texto); await w.close();
    },comentario);
    await pagina.locator("#copias-nombre").fill("Segunda copia");
    await pagina.locator("#copias-revisar").click();
    await pagina.locator("#copias-detalle").filter({hasText:/Segunda copia.*archivos/}).waitFor({state:"visible"});
    await pagina.locator("#copias-confirmar").click();
    const [segunda]=await Promise.all([
      contexto.waitForEvent("page"), pagina.getByRole("link",{name:"Ver Segunda copia en otra pestaña"}).click(),
    ]);
    await verificada(segunda);
    assert.equal(await consulta.locator('option[value="notas.txt"]').count(),0);
    await segunda.locator("#archivos").selectOption("notas.txt");
    assert.equal(await segunda.locator("#contenido").textContent(),comentario);
    // Un acceso por enlace roto no monta el proyecto anterior ni expone archivos.
    const desconocida=await contexto.newPage();
    await desconocida.goto(url+"consulta-copia.html#cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    await desconocida.getByText("No hay una copia lista con ese identificador.").waitFor();
    assert.equal(await desconocida.locator("#vista").isVisible(),false);

    await contexto.setOffline(true);
    await segunda.reload();
    await verificada(segunda);
    await segunda.locator("#archivos").selectOption("notas.txt");
    assert.equal(await segunda.locator("#contenido").textContent(),comentario);
    // Verifica las dos entradas de caché por separado incluso cuando el Chromium bajo CDP
    // no habilita la red del navegador para una pestaña nueva creada ya sin conexión.
    const cascarones = await pagina.evaluate(async ()=>{
      const clave = (await caches.keys()).find(k=>k.startsWith("apkc-studio-"));
      const cache = await caches.open(clave);
      return Promise.all(["./index.html", "./consulta-copia.html"].map(async ruta=>
        (await cache.match(ruta))?.text()));
    });
    assert.match(cascarones[0], /id="crear-proyecto"/);
    assert.doesNotMatch(cascarones[0], /src="\.\/consulta-copia\.mjs"/);
    assert.match(cascarones[1], /src="\.\/consulta-copia\.mjs"/);
    // El enlace real vuelve a la portada desde el visor ya controlado, no una pestaña vacía.
    await segunda.getByRole("link",{name:"APKC Studio",exact:true}).click();
    try {
      await segunda.locator("#crear-proyecto").waitFor({state:"visible"});
    } catch (e) {
      console.error("Portada offline", await segunda.evaluate(()=>({
        url:location.href, titulo:document.title, controlador:!!navigator.serviceWorker?.controller,
        aislamiento:crossOriginIsolated, clases:document.documentElement.className,
      })));
      throw e;
    }
    await contexto.setOffline(false);
    // Los bytes alterados no llegan al visor, aunque esa copia siga registrada.
    await pagina.evaluate(async id=>{
      const raiz=await navigator.storage.getDirectory();
      const proyectos=await raiz.getDirectoryHandle("proyectos");
      const copia=await proyectos.getDirectoryHandle(id);
      const archivo=await copia.getFileHandle("AndroidManifest.xml");
      const cambio=await archivo.createWritable();
      await cambio.write("no mostrar"); await cambio.close();
    },id1);
    await consulta.reload();
    await consulta.getByText(/La copia guardada falta o cambió/).waitFor();
    assert.equal(await consulta.locator("#vista").isVisible(),false);
    await pagina.locator("#copias-cerrar").click();
    assert.equal(await codigo.inputValue(),borrador);
    console.log("PASS: dos copias aisladas, consulta offline, texto verificado y enlace inválido sin editor montado");
    const otra=await abrir();
    await otra.evaluate(()=>{location.hash="#pestana"});
    await otra.locator("#menu-editor > summary").click();
    await otra.locator("#abrir-copias-proyecto").click();
    await otra.getByRole("button",{name:"Descargar ZIP de Mi copia de prueba"}).waitFor({state:"visible"});
    assert.equal(await otra.locator("#copias-lista li").count(),2);
    assert.deepEqual(errores,[]);
    console.log("PASS: Archivo → Copias guardadas en móvil, Escape devuelve foco, ZIP exacto y borrador intacto");
    console.log("PASS: otra pestaña encuentra la misma copia desde la interfaz");
  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
