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
      const bytes=await readFile(ruta===prefijo+"editor-copia.mjs" && process.env.APKC_EDITOR_MODULO ? process.env.APKC_EDITOR_MODULO : local);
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
    await select(rutaB);
    await select(rutaA);
    await campo.fill("primera modificada\nsegunda\n");
    await vista.getByRole("tab",{name:rutaA+" · Sin guardar",exact:true}).waitFor();
    await tap(vista.locator("#dividir-documentos"));
    await vista.locator("#documento-secundario").selectOption({label:rutaB});
    await vista.locator("#codigo-secundario:not([hidden])").waitFor();
    assert.equal(await inactivo.inputValue(),xml);
    // The first change and the split have completed; additional input must not
    // rewrite unchanged tab controls or pane attributes on every character.
    await campo.focus();
    await campo.press("Control+End");
    await vista.evaluate(()=>{
      const records=[];window.__mut=records;window.__observe=[];
      for(const id of ["barra-archivos","panel-archivo","grupo-codigo","codigo-principal","codigo-secundario"]){
        const o=new MutationObserver(ms=>records.push(...ms.map(m=>({id,target:m.target.id,kind:m.type,attr:m.attributeName}))));
        const subtree=id==="barra-archivos";
        o.observe(document.getElementById(id),{attributes:true,childList:subtree,subtree});
        window.__observe.push(o);
      }
    });
    await campo.pressSequentially("abcdefgh");
    const observadas=await vista.evaluate(()=>{for(const o of window.__observe)o.disconnect();return window.__mut;});
    const conteo=observadas.reduce((m,x)=>(m[x.id+":"+(x.attr??x.kind)]=(m[x.id+":"+(x.attr??x.kind)]??0)+1,m),{});
    console.log(JSON.stringify({touch:!!process.env.APKC_PRUEBA_TACTIL,transientMutations:observadas.length,counts:conteo}));
    assert.equal(observadas.length,0,"stable tab and pane controls must not produce DOM mutations for an already dirty document");
    assert.equal(await campo.inputValue(),"primera modificada\nsegunda\nabcdefgh");
    assert.equal(await inactivo.inputValue(),xml);
    assert.equal(await vista.getByRole("tab",{name:rutaA+" · Sin guardar",exact:true}).getAttribute("aria-selected"),"true");
    await tap(inactivo);
    await vista.waitForFunction(()=>document.querySelector("#codigo-secundario #texto")===document.activeElement);
    assert.equal(await campo.inputValue(),xml);
    assert.equal(await vista.getByRole("tab",{name:rutaB,exact:true}).getAttribute("aria-selected"),"true");
    assert.equal(await inactivo.inputValue(),"primera modificada\nsegunda\nabcdefgh");
    console.log("PASS: dirty input leaves stable tab/ARIA/layout controls untouched, real focus switch still updates; touch="+!!process.env.APKC_PRUEBA_TACTIL);
  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
