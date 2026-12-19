// Smoke de la interfaz pública, no del módulo aislado. Requiere un sitio empaquetado,
// Chromium/Playwright y unzip. Sirve exclusivamente en loopback, sin acceder a red externa.
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { execFileSync } = require("node:child_process");
const { readFile, realpath, mkdtemp, rm } = require("node:fs/promises");
const { resolve, extname, sep, join } = require("node:path");
const { tmpdir } = require("node:os");
const { chromium } = require("playwright");
async function conPlazo(promesa, ms, paso, caida) {
  let t;
  try {
    const perdido = caida ? [caida.then(() => { throw new Error(paso + ": cayó el renderer"); })] : [];
    return await Promise.race([promesa, ...perdido, new Promise((_, reject) => {
      t=setTimeout(()=>reject(new Error(paso+": agotado plazo")),ms);
    })]);
  } finally { clearTimeout(t); }
}

(async () => {
  const dist = await realpath(process.argv[2]);
  // Opcional: JAR Google 34 autentificado por el gestor y aapt2 externo.
  assert.ok(process.argv.length === 3 || process.argv.length === 5,
    "Uso: prueba-editor-exportacion.cjs <sitio> [<android-34.jar> <aapt2>]");
  const jar = process.argv[3] && await realpath(process.argv[3]);
  const aapt2 = process.argv[4] && await realpath(process.argv[4]);
  const controlSegundoBuild = process.env.STUDIO_CONFLICT_GATE === "build-control";
  const controlConflictoBase = process.env.STUDIO_CONFLICT_GATE === "build-resuelto-base";
  const pruebaBuildConflicto = process.env.STUDIO_CONFLICT_GATE === "build" || controlSegundoBuild || controlConflictoBase;
  if (pruebaBuildConflicto) assert.ok(jar && aapt2, "El caso Build necesita JAR y aapt2");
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
    let avisarCaidaA;
    const caidaA = new Promise(resolve => { avisarCaidaA = resolve; });
    page.on("crash", () => { console.error("DIAG: renderer A cayó"); avisarCaidaA(); });
    const errores=[];
    page.on("pageerror",error=>errores.push(error.message));
    await page.goto(url);
    await page.waitForFunction(()=>crossOriginIsolated && navigator.serviceWorker.controller &&
      document.body.dataset.vista==="crear");
    if (process.env.STUDIO_SESION_VIVA === "1") await page.locator("#plantilla").selectOption("contador");
    await page.locator("#crear-proyecto").click();
    await page.waitForFunction(()=>location.hash==="#pestana" &&
      estadoPestana.ruta?.endsWith("/AndroidManifest.xml") && !document.querySelector("#codigo").readOnly);
    if (process.env.STUDIO_PREVIA_DEMANDA === "1" || process.env.STUDIO_INTENCION) {
      await page.evaluate(async()=>{
        const m=await import("./pestana.js");
        const h=m.hospedador;
        window.__previewsVerificados=0;
        const original=h.previewBuildPropio.bind(h);
        h.previewBuildPropio=(...args)=>{window.__previewsVerificados++; return original(...args);};
      });
    }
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
      if (process.env.STUDIO_CONFLICT_GATE === "solo") {
        await nueva.close();
        const segundaVersion = editado.replace(version,"17.43-segundo-build");
        await codigo.fill(segundaVersion);
        const resultado = await conPlazo(page.evaluate(async () => {
          const r = await (await import("./pestana.js")).compilarDebug();
          return {codigo:r?.codigo, estado:document.querySelector("#estado-pestana")?.textContent,
            consola:document.querySelector("#consola-pestana")?.textContent?.slice(-1700)};
        }),45000,"Segundo build en una sola pestaña");
        assert.equal(resultado.codigo,0,JSON.stringify(resultado));
        const datos = await page.evaluate(async ()=>
          [...await (await import("./pestana.js")).hospedador.bytes("/proyecto/build/app.apk")]);
        await require("node:fs/promises").writeFile(apk,Buffer.from(datos));
        const resultadoBadging = execFileSync(aapt2,["dump","badging",apk],{encoding:"utf8"});
        assert.match(resultadoBadging,/^package:.*versionName='17\.43-segundo-build'/m);
        console.log("PASS: dos builds consecutivos en una sola pestaña");
      }

    }
    if (process.env.STUDIO_CONFLICT_GATE === "1" || pruebaBuildConflicto) {
      const ruta = "/proyecto/AndroidManifest.xml";
      const abrir = (p, ruta) => p.evaluate(async r =>
        (await import("./pestana.js")).abrir(r), ruta);
      await nueva.evaluate(() => { location.hash="#pestana"; });
      // Esperar a que se restaure la pestaña antes de abrir y editar.
      await nueva.waitForFunction(() => estadoPestana.ruta?.endsWith("/AndroidManifest.xml") &&
        !document.querySelector("#codigo").readOnly);
      await abrir(nueva,ruta);
      if (pruebaBuildConflicto) await nueva.waitForFunction(() =>
        document.querySelector("#codigo")?.value.includes("17.42-edicion-en-vivo"));
      const originalA = await codigo.inputValue();
      assert.equal(await nueva.locator("#codigo").inputValue(),originalA);
      const version = valor => originalA.replace(/android:versionName="[^"]*"/,
        'android:versionName="' + valor + '"');
      const local = version("local-a-conflicto");
      const remoto = version("remoto-b-conflicto");
      assert.notEqual(local,remoto);
      if (!controlSegundoBuild) await codigo.fill(local);
      await nueva.locator("#codigo").fill(remoto);
      await nueva.locator("#guardar-fichero").click();
      const leerApt = p => p.evaluate(async () =>
        [...await (await import("./pestana.js")).hospedador.bytes("/proyecto/build/app.apk")]);
      if (controlSegundoBuild) {
        await page.waitForFunction(valor=>document.querySelector("#codigo").value===valor,remoto,{timeout:15000});
        assert.equal(await page.locator("#conflicto-aviso").isVisible(),false);
        console.log("CONTROL: la revisión remota aparece en el editor limpio");
      } else {
        await page.locator("#conflicto-aviso").waitFor({state:"visible"});
        assert.equal(await codigo.inputValue(),local,"El conflicto debe conservar el borrador");
        await abrir(page,"/proyecto/res/layout/main.xml");
        await page.waitForFunction(() => estadoPestana.ruta === "/proyecto/res/layout/main.xml");
        if (!controlConflictoBase) {
        const apkAntes = pruebaBuildConflicto ? Buffer.from(await leerApt(page)) : null;
        const antes = descargas;
        let rechazoBuild = null;
        // Invocar exactamente la acción de Archivo y esperar su promesa, sin sleeps ni relojes falsos.
        const confirmaciones = [];
        const confirma = d=>{ confirmaciones.push(d.message()); return d.accept(); };
        page.on("dialog",confirma);
        try {
          if (pruebaBuildConflicto) {
            rechazoBuild = await page.evaluate(async () =>
              (await (await import("./pestana.js")).compilarDebug()) == null);
          } else await page.evaluate(async () => {
            window.__exportacionesConflicto=0;
            const click=HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click=function(){
              if (this.download && this.href.startsWith("blob:")) window.__exportacionesConflicto++;
              return click.call(this);
            };
            try { await (await import("./pestana.js")).exportarProyecto(); }
            finally { HTMLAnchorElement.prototype.click=click; }
          });
        } finally { page.off("dialog",confirma); }
        const resultado = await nueva.evaluate(async r => {
          const {hospedador}=await import("./pestana.js");
          await hospedador.refrescar(r);
          return hospedador.texto(r);
        },ruta);
        const apkIntacto = !pruebaBuildConflicto || apkAntes.equals(Buffer.from(await leerApt(page)));
        const intentos = pruebaBuildConflicto ? Number(!rechazoBuild) :
          await page.evaluate(()=>window.__exportacionesConflicto);
        assert.ok(intentos===0 && resultado===remoto && apkIntacto,
          JSON.stringify({intentos, apkIntacto, descargas:descargas-antes, remotoIntacto:resultado===remoto,
            remotoReemplazadoConLocal:resultado===local, confirmaciones}));
        }
        await abrir(page,ruta);
        assert.equal(await codigo.inputValue(),local,"Bloquear exportación conserva el borrador local");
        await page.locator("#conflicto-aviso").waitFor({state:"visible"});
        console.log(pruebaBuildConflicto
          ? "PASS: compilar bloquea el conflicto en pestaña inactiva y conserva APK previo"
          : "PASS: exportar bloquea el conflicto en pestaña inactiva sin escribir ni descargar");
        // Una elección explícita libera el bloqueo; no se pierde la salida saludable.
        await page.locator("#conflicto-remoto").click();
        await page.locator("#conflicto-aviso").waitFor({state:"hidden"});
      }
      assert.equal(await codigo.inputValue(),remoto);
      if (pruebaBuildConflicto && (controlSegundoBuild || process.env.STUDIO_REINTENTO === "1" || controlConflictoBase)) {
        if (process.env.STUDIO_CERRAR_SEGUNDA === "1") {
          console.log("REINTENTO: cerrando segunda pestaña");
          await conPlazo(nueva.close(),15000,"Cerrar segunda pestaña");
        }
        if (process.env.STUDIO_BUILD_COMPLETO === "1") {
          await page.evaluate(()=>{ document.querySelector("#inc-compilar").checked=false; });
        }
        console.log("REINTENTO: lanzando segundo build");
        const diagnostico = await conPlazo(page.evaluate(async () => {
          const resultado = await (await import("./pestana.js")).compilarDebug();
          return { codigo: resultado?.codigo, nulo: resultado == null,
            estado: document.querySelector("#estado-pestana")?.textContent,
            verificacion: document.querySelector("#estado-verificacion")?.textContent,
            consola: document.querySelector("#consola-pestana")?.textContent?.slice(-2400) };
        }),90000,"Segundo build después de aplicar la edición de otra pestaña");
        assert.equal(diagnostico.codigo,0,JSON.stringify(diagnostico));
        assert.match(diagnostico.verificacion,/v1 \(JAR signing\): ok/);
        assert.match(diagnostico.verificacion,/v2 \(APK Signature Scheme v2\): ok/);
        const salida = Buffer.from(await leerApt(page));
        const apkResuelto = join(tmp,"conflicto-resuelto.apk");
        await require("node:fs/promises").writeFile(apkResuelto,salida);
        const badgingResuelto = execFileSync(aapt2,["dump","badging",apkResuelto],{encoding:"utf8"});
        assert.match(badgingResuelto,/^package:.*versionName='remoto-b-conflicto'/m,JSON.stringify(diagnostico));
        console.log("PASS: el segundo APK incluye la versión remota y pasa verificación v1/v2");
        const total = Number(process.env.STUDIO_TOTAL_BUILDS || 2);
        assert.ok(Number.isInteger(total) && total>=2 && total<=12,"STUDIO_TOTAL_BUILDS debe ser 2–12");
        if (process.env.STUDIO_PREVIA_VISIBLE === "1") {
          await page.locator("#previa-modo-emulador").click();
          await page.waitForFunction(async () => {
            const {PREVIA_PANEL} = await import("./pestana.js");
            return PREVIA_PANEL.modeloCrudo()?.paquete === "com.mi.app" &&
              PREVIA_PANEL.apkDePrevia() === "build/app.apk";
          }, null, {timeout:30000});
          console.log("DIAG: emulador visible durante las compilaciones");
        }
        for (let i=3;i<=total;i++) {
          const version="reintento-estres-"+i;
          const m=(await codigo.inputValue()).replace(/android:versionName="[^"]*"/,
            'android:versionName="'+version+'"');
          await codigo.fill(m);
          const r=await conPlazo(page.evaluate(async()=>{
            const r=await (await import("./pestana.js")).compilarDebug();
            return {codigo:r?.codigo, verificacion:document.querySelector("#estado-verificacion")?.textContent,
              estado:document.querySelector("#estado-pestana")?.textContent};
          }),60000,"Compilación repetida "+i,caidaA);
          assert.equal(r.codigo,0,JSON.stringify(r));
          assert.match(r.verificacion,/v1 \(JAR signing\): ok/);
          assert.match(r.verificacion,/v2 \(APK Signature Scheme v2\): ok/);
          await require("node:fs/promises").writeFile(apkResuelto,Buffer.from(await leerApt(page)));
          const badging=execFileSync(aapt2,["dump","badging",apkResuelto],{encoding:"utf8"});
          assert.ok(badging.includes("versionName='"+version+"'"));
          assert.equal(await nueva.evaluate(()=>1+1),2);
          console.log("PASS: compilación "+i+" firmada/verificada, versión nueva y segunda pestaña activa");
        }
      } else if (!pruebaBuildConflicto) {
        const descargar = page.waitForEvent("download",{timeout:15000});
        await abrirExportar();
        const resuelto = join(tmp,"conflicto-resuelto.zip");
        await (await descargar).saveAs(resuelto);
        assert.deepEqual(execFileSync("unzip",["-p",resuelto,"AndroidManifest.xml"]),
          Buffer.from(remoto,"utf8"));
        console.log("PASS: elegir la versión remota permite continuar y el ZIP la incluye");
      }
    }
    if (process.env.STUDIO_PREVIA_FALLO === "1") {
      assert.ok(jar && aapt2);
      await page.waitForFunction(async () => {
        const {PREVIA_PANEL} = await import("./pestana.js");
        return PREVIA_PANEL.modeloCrudo()?.paquete === "com.mi.app";
      }, null, {timeout:30000});
      const resultado = await page.evaluate(async () => {
        const m = await import("./pestana.js");
        const panel = m.PREVIA_PANEL, h = m.hospedador;
        const bytes = await h.bytes("/proyecto/build/app.apk");
        const manual = await panel.abrirApkSoltada(new File([bytes], "prueba-fallo-previa.apk"));
        if (!manual || !panel.apkDePrevia().includes("previa-soltada")) throw new Error("sin APK manual");
        const anterior = {sesion:panel.idSesion(), ruta:panel.apkDePrevia(), modelo:panel.modeloCrudo()};
        let aperturas = 0;
        h.previewBuildPropio = async () => {
          aperturas++;
          return {codigo:1, error:"SONDA: preview sin modelo"};
        };
        const build = await m.compilarDebug();
        return {codigo: build?.codigo, aperturas, sesion: panel.idSesion() === anterior.sesion,
          ruta: panel.apkDePrevia() === anterior.ruta, modelo: panel.modeloCrudo() === anterior.modelo,
          verificacion: document.querySelector("#estado-verificacion")?.textContent,
          aviso: Array.from(document.querySelectorAll("[role=status]")).some(n =>
            n.textContent.includes("SONDA: preview sin modelo")) ||
            Array.from(document.querySelectorAll("[title]")).some(n => n.title.includes("SONDA: preview sin modelo"))};
      });
      assert.equal(resultado.codigo,0,JSON.stringify(resultado));
      assert.match(resultado.verificacion,/v1 \(JAR signing\): ok/);
      assert.match(resultado.verificacion,/v2 \(APK Signature Scheme v2\): ok/);
      assert.equal(resultado.aperturas,1);
      assert.ok(resultado.sesion && resultado.ruta && resultado.modelo && resultado.aviso,JSON.stringify(resultado));
      console.log("PASS: build firmado y verificado; el error de su vista no desarma la APK manual");
    }
    if (process.env.STUDIO_INTENCION) {
      assert.ok(jar && aapt2, "La intención requiere compilar un APK real");
      assert.equal(await page.evaluate(()=>window.__previewsVerificados),0);
      const modo = process.env.STUDIO_INTENCION || "manual";
      assert.ok(["manual","respuesta","apagado"].includes(modo));
      const dosCuadros = () => page.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const abrirManual = () => page.evaluate(async () => {
        const {PREVIA_PANEL, hospedador} = await import("./pestana.js");
        const apk = await hospedador.bytes("/proyecto/build/app.apk");
        await PREVIA_PANEL.abrirApkSoltada(new File([apk], "prueba-manual.apk"));
        return {ruta:PREVIA_PANEL.apkDePrevia(), sesion:PREVIA_PANEL.idSesion()};
      });
      if (modo === "respuesta") {
        await page.evaluate(async () => {
          const h = (await import("./pestana.js")).hospedador;
          const preview = h.previewBuildPropio.bind(h);
          h.previewBuildPropio = async (...args) => {
            const resultado = await preview(...args);
            return new Promise(resolver => {
              window.__liberarPrevia = () => resolver(resultado);
            });
          };
        });
        await page.locator("#previa-modo-emulador").click();
        await page.waitForFunction(() => typeof window.__liberarPrevia === "function",null,{timeout:30000});
        const abierta = await abrirManual();
        assert.match(abierta.ruta,/previa-soltada/);
        await page.evaluate(() => window.__liberarPrevia());
        await page.waitForFunction(async () => !(await navigator.locks.query()).held.some(
          lock => lock.name === "apkc-studio:/proyecto"));
        assert.deepEqual(await page.evaluate(async () => {
          const p = (await import("./pestana.js")).PREVIA_PANEL;
          return {ruta:p.apkDePrevia(),sesion:p.idSesion()};
        }), abierta, "La respuesta tardía no pisa ni la ruta ni la sesión manual");
      } else if (modo === "manual") {
        const abierta = await abrirManual();
        assert.match(abierta.ruta,/previa-soltada/);
        await page.locator("#previa-modo-emulador").click();
        await dosCuadros();
        assert.equal(await page.evaluate(() => window.__previewsVerificados),0);
        assert.deepEqual(await page.evaluate(async () => {
          const p = (await import("./pestana.js")).PREVIA_PANEL;
          return {ruta:p.apkDePrevia(),sesion:p.idSesion()};
        }), abierta, "El APK seleccionado gana antes de mostrar el panel");
      } else {
        await page.evaluate(() => {
          document.getElementById("previa-modo-emulador").click();
          document.getElementById("previa-energia").click();
        });
        await dosCuadros();
        assert.equal(await page.evaluate(() => window.__previewsVerificados),0);
        assert.equal(await page.evaluate(async () =>
          (await import("./pestana.js")).PREVIA_PANEL.aceptaVistaAutomatica()), false);
      }
      console.log("PASS: intención explícita del emulador (" + modo + ")");
    }
    if (process.env.STUDIO_PREVIA_DEMANDA === "1") {
      assert.equal(await page.evaluate(()=>window.__previewsVerificados),0,"editar XML no ejecuta el preview");
      if (process.env.STUDIO_PREVIA_DESTINO_CAMBIO === "1") {
        await nueva.evaluate(async()=>{
          const m=await import("./pestana.js");
          const r=await navigator.locks.request("apkc-studio:/proyecto",()=>m.hospedador.escribir(
            "/proyecto/build/app.apk",new Uint8Array([9,8,7,6])));
          if(r?.tipo==="error")throw Error(r.error);
        });
      }
      if (process.env.STUDIO_PREVIA_MOVIL === "1") {
        await page.setViewportSize({width:390,height:844});
        await page.evaluate(()=>{ location.hash="#vista"; });
        await page.waitForFunction(()=>document.body.dataset.vista==="vista");
      } else await page.locator("#previa-modo-emulador").click();
      if (process.env.STUDIO_PREVIA_DESTINO_CAMBIO === "1") {
        await page.waitForFunction(()=>/build\/app\.apk cambió/.test(
          document.querySelector("#estado-pestana")?.textContent||""));
        assert.equal(await page.evaluate(()=>window.__previewsVerificados),0);
        console.log("PASS: el APK reemplazado por otra pestaña no abre en el emulador");
      } else {
      // Esperar un booleano síncrono. Playwright puede considerar una promesa como
      // valor truthy antes de resolverla, incluso si termina devolviendo false.
      await page.evaluate(async()=>{
        const m=await import("./pestana.js");
        window.__apkcPanelPrueba=m.PREVIA_PANEL;
      });
      await page.waitForFunction(()=>window.__previewsVerificados===1 &&
        window.__apkcPanelPrueba?.modeloCrudo()?.paquete==="com.mi.app",null,{timeout:30000});
      assert.equal(await page.evaluate(()=>window.__apkcPanelPrueba.apkDePrevia()),"build/app.apk");
      console.log("PASS: Emulador abre el último APK exactamente una vez");
      if (process.env.STUDIO_SESION_VIVA === "1") {
        await page.waitForFunction(()=>window.__apkcPanelPrueba.tieneSesion());
        const pulsar=async ()=>{
          const pos=await page.evaluate(async()=>{
            const {rectsEscalados}=await import("./vista-previa.js");
            const canvas=document.querySelector("#previa-lateral-canvas, #vista-render-canvas");
            const caja=canvas.getBoundingClientRect();
            const {ancho,alto}=canvas.__espacio ?? {ancho:canvas.clientWidth,alto:canvas.clientHeight};
            const btn=rectsEscalados(window.__apkcPanelPrueba.modeloCrudo(),ancho,alto).find(r=>r.id==="id/pulsar");
            const x=caja.left+(btn.x+btn.ancho/2)*caja.width/ancho;
            const y=caja.top+(btn.y+btn.alto/2)*caja.height/alto;
            if(document.elementFromPoint(x,y)!==canvas)throw Error("El botón Android no recibe el puntero");
            return {x,y};
          });
          await page.mouse.click(pos.x,pos.y);
        };
        const esperarTotal=total=>page.waitForFunction(n=>
          window.__apkcPanelPrueba.modeloCrudo()?.raiz?.hijos?.some(h=>h.id==="id/total" &&
            (h.textoDinamico || h.texto)==="Pulsos: "+n),total);
        const estado=()=>page.evaluate(()=>window.__apkcPanelPrueba.estado());
        await esperarTotal(0);
        await pulsar();
        await esperarTotal(1);
        const primera=await estado();
        assert.equal(primera.instanciasSesion,1);
        const rc=await page.evaluate(async()=>(await (await import("./pestana.js")).hospedador.ejecutar(["--version"])).codigo);
        assert.equal(rc,0);
        await pulsar();
        await esperarTotal(2);
        const segunda=await estado();
        assert.equal(segunda.instanciasSesion,primera.instanciasSesion);
        assert.equal(segunda.sesion,primera.sesion);
        console.log("PASS: dos clics reales conservaron la misma sesión Android durante una orden de consola");
      }
      }
    }
    assert.deepEqual(errores,[]);
    console.log("PASS: cancelar no escribe ni descarga; aceptar exporta los bytes guardados y segunda pestaña los recupera");
  } finally {
    await browser?.close();
    await new Promise(r=>server.close(r));
    await rm(tmp,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
