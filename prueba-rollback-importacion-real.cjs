// Prueba real de autosave, revisiones y reemplazo concurrente. Solo loopback con Chromium/Playwright.
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile, realpath } = require("node:fs/promises");
const { resolve, extname, sep, join } = require("node:path");
const { chromium } = require("playwright");
(async () => {
  const dist = await realpath(process.argv[2]);
  assert.equal(process.argv.length,3,"Uso: prueba-manifiesto-y-cambio-proyecto.cjs <sitio-empaquetado>");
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
    const ruta = "/proyecto/AndroidManifest.xml";
    const invalido = "<LinearLayout/>";
    await codigo.fill(invalido);
    await page.waitForFunction(ruta => {
      const doc = window.documentosEditorActual();
      const auto = doc?.estadoAutoguardado();
      const estado = doc?.estado(ruta);
      return estado?.texto === "<LinearLayout/>" && auto &&
        ((auto.estado === "error" && auto.ruta === ruta) || estado.guardado === "<LinearLayout/>");
    },ruta,{timeout:15000});
    console.log(await page.evaluate(async ruta=>{const m=await import("./pestana.js");return {auto:m.documentosEditorActual()?.estadoAutoguardado(),sucio:m.documentosEditorActual()?.estado(ruta)?.sucio};},ruta));
    await page.evaluate(async ruta => (await import("./pestana.js")).hospedador.refrescar(ruta),ruta);
    assert.equal(await leer(page),bytesAntes,"El autosave no debe cambiar los bytes guardados");
    assert.equal(await codigo.inputValue(),invalido,"El borrador se conserva");
    await page.waitForFunction(()=>/no se ha guardado/.test(document.querySelector("#marca-sucio").getAttribute("aria-label") || ""),null,{timeout:6000});
    assert.match(await page.locator("#marca-sucio").getAttribute("aria-label"),/no se ha guardado/);
    const corregido = original + "\n<!-- validado en navegador -->";
    await codigo.fill(corregido);
    await page.waitForFunction(esperado => {
      return window.documentosEditorActual().estado("/proyecto/AndroidManifest.xml")?.guardado === esperado;
    },corregido,{timeout:7000}).catch(async e=>{console.error(await page.evaluate(async ()=>({auto:window.documentosEditorActual()?.estadoAutoguardado(),locks:await navigator.locks.query()})));throw e;});
    assert.equal(await leer(page),corregido);
    console.log("PASS: autosave conserva el manifiesto válido y el borrador; al corregirlo guarda por OPFS");
    await codigo.fill("<manifest><application></manifest>");
    await page.waitForFunction(ruta => {
      const a = window.documentosEditorActual()?.estadoAutoguardado();
      return a?.estado === "error" && a.ruta === ruta && /XML inválido/.test(a.motivo);
    },ruta,{timeout:10000});
    assert.equal(await leer(page),corregido,"Una etiqueta manifest sin cierre coherente tampoco se guarda");
    await codigo.fill(corregido);
    const otroManual = corregido + "\n<!-- revisión manual -->";
    await codigo.fill(otroManual);
    const revision = await page.evaluate(async ruta => {
      const m = await import("./pestana.js");
      await m.guardar();
      return {
        disco:localStorage.getItem("apkc-studio/rev/"+encodeURIComponent(ruta)),
        editor:window.documentosEditorActual().estado(ruta).revision,
      };
    },ruta);
    assert.equal(await leer(page),otroManual);
    assert.equal(revision.disco,revision.editor,"La revisión que verifica el adaptador no se sustituye desde UI");
    console.log("PASS: XML roto rechazado y guardado manual conserva revisión canónica");
    const B = await context.newPage();
    await B.goto(url);
    await B.waitForFunction(() => navigator.serviceWorker.controller && document.querySelector("#crear-proyecto"));
    await B.evaluate(async () => {
      const {hospedador} = await import("./pestana.js");
      const original = hospedador.limpiar.bind(hospedador);
      hospedador.limpiar = async (ruta,...mas) => {
        if (ruta === "/proyecto" && !window.__enCreacion) {
          window.__enCreacion = true;
          await new Promise(resolver => { window.__soltarCreacion = resolver; });
        }
        return original(ruta,...mas);
      };
    });
    B.on("dialog",d=>d.accept());
    await B.evaluate(() => { document.querySelector("#crear-proyecto").click(); });
    await B.waitForFunction(() => typeof window.__soltarCreacion === "function",null,{timeout:10000});
    await page.evaluate(async ruta => {
      const {hospedador} = await import("./pestana.js");
      const original = hospedador.escribir.bind(hospedador);
      window.__intentosBorrador = 0;
      hospedador.escribir = (r,...mas) => {
        if (r === ruta) window.__intentosBorrador++;
        return original(r,...mas);
      };
    },ruta);
    const obsoleto = otroManual+"\n<!-- borrador anterior en cola -->";
    await codigo.fill(obsoleto);
    await page.waitForFunction(async () => (await navigator.locks.query()).pending.some(x =>
      x.name === "apkc-studio:/proyecto"),null,{timeout:12000});
    assert.equal(await page.evaluate(()=>window.__intentosBorrador),0);
    await B.evaluate(() => { window.__soltarCreacion(); });
    await B.waitForFunction(() => location.hash === "#pestana" &&
      estadoPestana.ruta?.endsWith("/AndroidManifest.xml"),null,{timeout:15000});
    await page.waitForFunction(async () => !(await navigator.locks.query()).pending.some(x =>
      x.name === "apkc-studio:/proyecto"),null,{timeout:8000});
    const nuevo = await leer(B);
    assert.ok(nuevo.includes("<manifest") && !nuevo.includes("borrador anterior"),nuevo);
    assert.equal(await page.evaluate(()=>window.__intentosBorrador),0);
    await page.waitForFunction(async ruta => (await import("./pestana.js")).documentoDe(ruta)?.proyectoSustituido,
      ruta,{timeout:12000});
    assert.equal(await codigo.inputValue(),obsoleto,"A conserva el texto mientras indica que pertenece al proyecto anterior");
    assert.equal(await page.evaluate(async () => (await import("./pestana.js")).guardar()),false);
    assert.equal(await leer(B),nuevo,"El guardado manual de A tampoco cambia el proyecto nuevo");
    const reserva = await B.evaluate(async ruta => {
      const {hospedador, importarProyecto, abrir} = await import("./pestana.js");
      const {zipDelArbol} = await import("./proyecto.js");
      const previo = await hospedador.texto(ruta);
      const otro = "/proyecto/res/values/strings.xml";
      const textoOtro = await hospedador.texto(otro);
      const original = hospedador.escribir.bind(hospedador);
      let inyectado = 0;
      hospedador.escribir = (r,...args) => {
        if (r === "/proyecto/no-debe-quedar.txt" && !inyectado++) {
          return {tipo:"error",error:"SONDA: segunda escritura falló"};
        }
        return original(r,...args);
      };
      const zip = zipDelArbol([["AndroidManifest.xml",'<?xml version="1.0"?><manifest package="com.prueba.falla"><application/></manifest>'],
        ["no-debe-quedar.txt","no queda"]]);
      const confirmar = window.confirm;
      window.confirm = () => true;
      try {
        await importarProyecto(new File([zip],"fallida.zip",{type:"application/zip"}));
      } finally { window.confirm = confirmar; hospedador.escribir = original; }
      const aviso = document.querySelector("#estado-pestana")?.textContent;
      const copia = await hospedador.texto(ruta);
      const resto = await hospedador.texto(otro);
      const ausente = !(await hospedador.leer("/proyecto/no-debe-quedar.txt"))?.bytes;
      const reabierto = await abrir(otro);
      return {inyectado,aviso,reabierto,igual:copia===previo&&resto===textoOtro,ausente};
    },ruta);
    assert.ok(reserva.inyectado === 1 && reserva.reabierto && reserva.igual && reserva.ausente &&
      reserva.aviso.includes("SONDA: segunda escritura falló"),JSON.stringify(reserva));
    console.log("PASS: la importación con fallo restaura el manifiesto y los recursos, permite reabrir y no deja archivos nuevos");
    assert.deepEqual(errores,[]);
    console.log("PASS: reconstrucción real en B no admite escrituras del borrador pendiente ni manual de A");


  } finally {
    await browser?.close();
    await new Promise(r=>server.close(r));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
