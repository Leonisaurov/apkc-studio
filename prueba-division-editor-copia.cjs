const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile, realpath } = require("node:fs/promises");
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
    const contexto = await navegador.newContext(process.env.APKC_PRUEBA_TACTIL ?
      {viewport:{width:390,height:720},hasTouch:true,isMobile:true} : {});
    const url = "http://127.0.0.1:"+servidor.address().port+prefijo;
    await contexto.route("**/*",r=>r.request().url().startsWith(url) ? r.continue() : r.abort());
    const abrir = async()=>{
      const p=await contexto.newPage();
      await p.goto(url);
      await p.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
      return p;
    };
    const a=await abrir();
    await a.getByText("Aquí aparecerán los proyectos que crees, importes o prepares para editar.",{exact:true}).waitFor();
    const b=await abrir();
    const ids = Array.from({length:3},(_,i)=>"abcdefde-abcd-4abc-8abc-"+String(i).padStart(12,"0"));
    const ruta = id => "proyectos/"+id;
    const acceso=(p, archivo, escribir)=>p.evaluate(async({archivo,escribir})=>{
      const partes=archivo.split("/");
      let d=await navigator.storage.getDirectory();
      try {
        for(const nombre of partes.slice(0,-1)) d=await d.getDirectoryHandle(nombre,{create:escribir!==undefined});
        const f=await d.getFileHandle(partes.at(-1),{create:escribir!==undefined});
        if(escribir===undefined) return [...new Uint8Array(await (await f.getFile()).arrayBuffer())];
        const w=await f.createWritable();
        await w.write(Uint8Array.from(escribir)); await w.close();
        return true;
      }catch(e){if(e.name==="NotFoundError")return null;throw e;}
    },{archivo,escribir});
    const texto=async(p,path)=>Buffer.from(await acceso(p,path)).toString("utf8");
    const guardar=(p,path,s)=>acceso(p,path,[...Buffer.from(s)]);
    const preparar=(p,id)=>p.evaluate(async id=>{
      const {hospedador}=await import("./pestana.js");
      const {abrirRegistroCopias,crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
      const registro=await abrirRegistroCopias();
      try {
        const copia=crearCopiaProyectoLegacy({fs:hospedador,registro,generacionActual:()=>"fixture",generarId:()=>id});
        const t=await copia.preparar({nombre:"Copia "+id.at(-1),build:{minSdk:21,targetSdk:34,compileSdk:34}});
        return (await copia.confirmar(t)).identidad.id;
      } finally { registro.cerrar(); }
    },id);
    const xml='<manifest package="com.ejemplo.app" xmlns:a="http://schemas.android.com/apk/res/android">'+
      '<uses-sdk a:minSdkVersion="21" a:targetSdkVersion="34"/><application/></manifest>';
    const rel="res/raw/nota.txt", marcador="/sdk/estado-prueba.txt";
    await guardar(a,"proyecto/AndroidManifest.xml",xml);
    await guardar(a,"proyecto/"+rel,"\ufeffprimera\r\nsegunda\r\n");
    await guardar(a,"proyecto/res/raw/lineas-mixtas.txt","a\r\nb\nc\n");
    await guardar(a,"proyecto/res/raw/largo.txt",Array.from({length:200},(_,i)=>"Línea "+i).join("\n"));
    await acceso(a,"proyecto/res/raw/binario.dat",[0,255,24,82]);
    await guardar(a,marcador.slice(1),"SDK intacto");
    await preparar(a,ids[0]);
    await guardar(a,"proyecto/"+rel,"otra copia\n");
    await preparar(a,ids[1]);
    await guardar(a,"proyecto/"+rel,"original intacto");
    const asistente=async id=>{
      const p=await contexto.newPage();
      await p.goto(url+"consulta-copia.html#"+id);
      await p.getByRole("button",{name:"Abrir copia editable",exact:true}).click();
      await p.waitForURL(/\/editor-copia\.html#[a-f0-9-]+$/);
      await p.locator("#archivos").waitFor({state:"visible"});
      await p.locator("#texto").waitFor({state:"visible"});
      assert.equal(p.workers().length,0);
      return p;
    };
    const vista=await asistente(ids[0]);
    const idA=new URL(vista.url()).hash.slice(1);
    const campo=vista.locator("#texto"), inactivo=vista.locator("#texto-inactivo");
    const rutaA="res/raw/nota.txt", rutaB="AndroidManifest.xml";
    const tap=b=>process.env.APKC_PRUEBA_TACTIL?b.tap():b.click();
    const select=async r=>{
      await vista.locator("#archivos").selectOption(r);
      await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    };
    const guardarActual=async()=>{
      await tap(vista.locator("#guardar"));
      await vista.getByText("Guardado.",{exact:true}).waitFor();
      await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    };
    await contexto.setOffline(true);
    await select(rutaA);
    await campo.fill("primera mod 😀\nsegunda\n");
    await campo.evaluate(e=>e.setSelectionRange(8,11));
    await tap(vista.locator("#dividir-documentos"));
    const elegir=vista.locator("#documento-secundario");
    await elegir.selectOption({label:rutaB});
    await vista.locator("#codigo-secundario:not([hidden])").waitFor();
    assert.equal(await vista.locator("#codigo-principal #texto").count(),1);
    assert.equal(await campo.inputValue(),"primera mod 😀\nsegunda\n");
    assert.equal(await inactivo.inputValue(),xml);
    await tap(inactivo);
    await vista.waitForFunction(()=>document.querySelector("#codigo-secundario #texto")===document.activeElement);
    assert.equal(await campo.inputValue(),xml);
    const modificado=xml.replace("<application/>","<application a:label=\"Second\"/>");
    // The tap itself must transfer native focus: send keyboard input without
    // Playwright fill() (which would hide a second required click).
    await vista.keyboard.press("Control+a");
    await vista.keyboard.insertText(modificado);
    assert.equal(await campo.inputValue(),modificado);
    await tap(inactivo);
    await vista.waitForFunction(()=>document.querySelector("#codigo-principal #texto")===document.activeElement);
    assert.equal(await campo.inputValue(),"primera mod 😀\nsegunda\n");
    assert.equal(await campo.evaluate(e=>e.selectionStart),8);
    assert.equal(await campo.evaluate(e=>e.selectionEnd),11);
    assert.equal(await vista.locator("#exportar-copia").isDisabled(),true);
    // IME blocks switching and explicit tab close until composition is done.
    await campo.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));
    assert.equal(await vista.locator("#dividir-documentos").isDisabled(),true);
    assert.equal(await inactivo.isDisabled(),true);
    await inactivo.evaluate(e=>{e.focus();e.click();});
    await vista.getByRole("tab",{name:rutaB+" · Sin guardar",exact:true}).press("Enter");
    assert.equal(await vista.locator("#archivos").inputValue(),rutaA);
    assert.equal(await campo.inputValue(),"primera mod 😀\nsegunda\n");
    await campo.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));
    await vista.waitForFunction(()=>!document.querySelector("#dividir-documentos").disabled);
    // Selecting the visible secondary by tab/selector swaps the slots.
    await select(rutaB);
    assert.equal(await vista.locator("#codigo-principal #texto").count(),1);
    assert.match(await campo.inputValue(),/Second/);
    assert.equal(await inactivo.inputValue(),"primera mod 😀\nsegunda\n");
    await guardarActual();
    assert.equal(await vista.locator("#exportar-copia").isDisabled(),true);
    await tap(inactivo);
    await vista.waitForFunction(()=>document.querySelector("#archivos").value==="res/raw/nota.txt");
    assert.equal(await campo.inputValue(),"primera mod 😀\nsegunda\n");
    await guardarActual();
    assert.equal(await texto(a,ruta(idA)+"/"+rutaA),"\ufeffprimera mod 😀\r\nsegunda\r\n");
    assert.match(await texto(a,ruta(idA)+"/"+rutaB),/Second/);
    assert.equal(await vista.locator("#exportar-copia").isDisabled(),false);
    const [zip]=await Promise.all([vista.waitForEvent("download"),tap(vista.locator("#exportar-copia"))]);
    assert.match(zip.suggestedFilename(),/\.zip$/);
    const entradas=await vista.evaluate(async bytes=>{
      const {normalizarEntradas,leerZip}=await import("./proyecto.js");
      return Object.fromEntries(normalizarEntradas(await leerZip(Uint8Array.from(bytes)))
        .filter(e=>!e.dir).map(e=>[e.ruta,[...e.datos]]));
    },[...await readFile(await zip.path())]);
    assert.equal(Buffer.from(entradas[rutaA]).toString(),"\ufeffprimera mod 😀\r\nsegunda\r\n");
    assert.match(Buffer.from(entradas[rutaB]).toString(),/Second/);
    assert.equal(await texto(a,ruta(ids[0])+"/"+rutaA),"\ufeffprimera\r\nsegunda\r\n");
    await campo.evaluate(e=>e.setSelectionRange(8,11));
    await vista.reload();
    await vista.locator("#codigo-secundario:not([hidden]) #texto").waitFor({state:"visible"});
    assert.equal(await campo.inputValue(),"primera mod 😀\nsegunda\n");
    assert.equal(await campo.evaluate(e=>e.selectionStart),8);
    assert.equal(await campo.evaluate(e=>e.selectionEnd),11);
    assert.match(await inactivo.inputValue(),/Second/);
    await tap(vista.locator("#dividir-documentos"));
    assert.equal(await vista.locator("#codigo-secundario").isHidden(),true);
    assert.equal(await vista.locator("#codigo-principal #texto").count(),1);
    assert.equal(await campo.inputValue(),"primera mod 😀\nsegunda\n");
    assert.equal(await vista.getByRole("tab",{name:rutaB,exact:true}).count(),1);
    // Long documents keep independent scroll positions with no horizontal
    // page overflow, in side-by-side desktop or stacked mobile layout.
    await tap(vista.locator("#dividir-documentos"));
    await elegir.selectOption({label:"res/raw/largo.txt"});
    await vista.locator("#codigo-secundario:not([hidden])").waitFor();
    await tap(inactivo);
    await vista.waitForFunction(()=>document.querySelector("#archivos").value==="res/raw/largo.txt");
    const desplazamiento=await campo.evaluate(e=>{
      const pagina=scrollY;e.setSelectionRange(3,6);e.scrollTop=850;
      if(scrollY!==pagina)throw Error("El desplazamiento del campo movió la página");
      return e.scrollTop;
    });
    assert.ok(desplazamiento>400);
    await tap(inactivo);
    await vista.waitForFunction(()=>document.querySelector("#archivos").value==="res/raw/nota.txt");
    await tap(inactivo);
    await vista.waitForFunction(()=>document.querySelector("#archivos").value==="res/raw/largo.txt");
    assert.equal(await campo.evaluate(e=>e.selectionStart),3);
    assert.equal(await campo.evaluate(e=>e.selectionEnd),6);
    assert.ok(Math.abs(await campo.evaluate(e=>e.scrollTop)-desplazamiento)<3);
    // Programmatic focus (no auto scrolling from the test harness) preserves
    // page position even while the editor gets moved to the other panel.
    const pagina=await inactivo.evaluate(e=>{const y=scrollY;e.focus({preventScroll:true});return [y,scrollY];});
    assert.equal(pagina[0],pagina[1]);
    await inactivo.evaluate(e=>{const y=scrollY;e.focus({preventScroll:true});if(scrollY!==y)throw Error("Saltó la página");});
    assert.equal(await vista.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);
    await tap(inactivo);
    await tap(vista.locator("#dividir-documentos"));
    // A conflict while the other pane has focus must still veto ZIP and close.
    await tap(vista.locator("#dividir-documentos"));
    await elegir.selectOption({label:rutaB});
    await vista.locator("#codigo-secundario:not([hidden])").waitFor();
    await tap(inactivo);
    await vista.waitForFunction(()=>document.querySelector("#archivos").value==="AndroidManifest.xml");
    const guardadoXml=await campo.inputValue();
    const local=guardadoXml.replace("Second","Local");
    const remoto=guardadoXml.replace("Second","Remote");
    await campo.fill(local);
    await tap(inactivo);
    await vista.waitForFunction(()=>document.querySelector("#archivos").value==="res/raw/nota.txt");
    const otra=await contexto.newPage();
    await otra.goto(vista.url());await otra.locator("#texto").waitFor({state:"visible"});
    await otra.locator("#archivos").selectOption(rutaB);
    await otra.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    await otra.locator("#texto").fill(remoto);
    await tap(otra.locator("#guardar"));
    await otra.getByText("Guardado.",{exact:true}).waitFor();
    await vista.getByRole("tab",{name:rutaB+" · Conflicto",exact:true}).waitFor();
    assert.equal(await inactivo.inputValue(),local);
    assert.equal(await vista.locator("#exportar-copia").isDisabled(),true);
    await tap(inactivo);
    assert.equal(await campo.inputValue(),local);
    assert.equal(await campo.getAttribute("readonly"),"");
    await tap(vista.locator("#cerrar-archivo"));
    assert.equal(await campo.inputValue(),local);
    assert.match(await vista.locator("#aviso-archivo").textContent(),/Resuelve el conflicto/);
    assert.equal(await texto(a,ruta(idA)+"/"+rutaB),remoto);
    console.log("PASS: secondary conflict is retained, close and export veto, disk not overwritten");
    console.log("PASS: split edit, focus, selection, swap, IME, both saves and ZIP offline");
  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
