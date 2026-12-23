const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const dist=process.argv[2]?await realpath(process.argv[2]):null;
 const s=createServer(async(req,res)=>{
  const p=new URL(req.url,"http://localhost").pathname.slice(1),f=resolve(__dirname,p);
  if(!p)return res.writeHead(200,{"Content-Type":"text/html"}).end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Metadatos de laboratorio</title><link rel="stylesheet" href="./panel-metadatos-proyecto-fixture.css"><main id="montaje"></main><script type="module" src="./inicio-prueba.mjs"></script>');
  if(p==="inicio-prueba.mjs")return res.writeHead(200,{"Content-Type":"text/javascript"}).end(`
   import {abrirRegistroNuevosV2Fixture} from "./registro-proyectos-v2-fixture.mjs";
   import {montarPanelMetadatosFixture} from "./panel-metadatos-proyecto-fixture.mjs";
   window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:a=>a.espacio==="apkc-registro-nuevos-v2-fixture-v1"&&a.version===1});
   // Gates are test scheduling only; all metadata reads/writes still use
   // the real registry. Force a newer refresh to supersede the commit read.
   window.carrera={armar:false,activa:false,gates:[]};
   const registro={...reg,
     async cambiarPapelera(...args){
       const r=await reg.cambiarPapelera(...args);
       if(carrera.armar){carrera.armar=false;carrera.activa=true;}
       return r;
     },
     async listarMetadatos(opciones){
       if(carrera.activa&&!opciones?.papelera)await new Promise(r=>carrera.gates.push(r));
       return reg.listarMetadatos(opciones);
     }};
   window.panel=montarPanelMetadatosFixture(document.querySelector("#montaje"),{registro});`);
  if(p==="proveedor-editor-copia.mjs"&&dist)return res.writeHead(200,{"Content-Type":"text/javascript"}).end('export {abrirProveedorEditorFixture as abrirProveedorEditorCopia} from "./proveedor-editor-copia-fixture.mjs";');
  if(!f.startsWith(__dirname+sep)||!/^[-a-zA-Z0-9_/]+\.(?:mjs|js|css|html|json|wasm|svg|png)$/.test(p))return res.writeHead(404).end();
  const mime={".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".html":"text/html",".json":"application/json",".wasm":"application/wasm",".svg":"image/svg+xml",".png":"image/png"};
  try{
    let datos;try{datos=await readFile(f);}catch{if(!dist)throw Error();const alt=resolve(dist,p);if(!alt.startsWith(dist+sep))throw Error();datos=await readFile(alt);}
    res.writeHead(200,{"Content-Type":mime[extname(f)],"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(datos);
  }catch{res.writeHead(404).end();}
 });
 await new Promise(r=>s.listen(0,"127.0.0.1",r));let b;
 try{
  b=await chromium.launch({executablePath:process.env.CHROME});
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await b.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
  const url="http://127.0.0.1:"+s.address().port+"/",externas=[],errores=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  async function abrir(p=null){p??=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url);await p.waitForFunction(()=>!!window.panel);return p;}
  const a=await abrir(),c=await abrir();
  const id=await a.evaluate(async()=>{
    const {zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s),zip=new Blob([zipDelArbol([["AndroidManifest.xml",enc('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.ejemplo.meta"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>')],["res/raw/origen.txt",enc("fuente intacta")]])]);
    return (await reg.crearDesdeZip(zip,{nombre:"Original",api:34})).id;
  });
  const press=loc=>touch?loc.tap():loc.click(),ren=(p,n)=>p.getByRole("button",{name:"Renombrar "+n,exact:true}),
    mov=(p,n)=>p.getByRole("button",{name:"Mover a papelera "+n,exact:true}),
    dialog=p=>p.getByRole("dialog"),nom=p=>dialog(p).getByRole("textbox",{name:"Nombre del proyecto"});
  async function completarLecturasSolapadas(p){
    await p.waitForFunction(()=>carrera.gates.length>=1);
    await p.evaluate(()=>{window.refrescoExtra=panel.actualizar();});
    await p.waitForFunction(()=>carrera.gates.length>=2);
    // Complete the superseded refresh first. No newer list has painted yet.
    await p.evaluate(()=>carrera.gates[0]());
    await p.waitForFunction(()=>document.querySelector(".metadatos-fixture form")?.getAttribute("aria-busy")==="false");
    await p.evaluate(async()=>{carrera.activa=false;carrera.gates.slice(1).forEach(r=>r());await refrescoExtra;});
  }
  await press(a.getByRole("button",{name:"Actualizar"}));await ren(a,"Original").waitFor();
  await press(c.getByRole("button",{name:"Actualizar"}));await ren(c,"Original").waitFor();
  assert.equal(await a.getByRole("link",{name:"Original",exact:true}).getAttribute("href"),"./editor-copia.html#"+id);
  // Rename dialog remains bound to the CAS captured when opened.
  await press(ren(a,"Original"));await nom(a).fill("Cambio obsoleto");
  await press(ren(c,"Original"));await nom(c).fill("Nuevo");await press(dialog(c).getByRole("button",{name:"Guardar nombre"}));
  await ren(c,"Nuevo").waitFor();await a.getByRole("link",{name:"Nuevo",exact:true}).waitFor({state:"attached"});
  await press(dialog(a).getByRole("button",{name:"Guardar nombre"}));
  await dialog(a).getByRole("alert").filter({hasText:"No se confirmó"}).waitFor();
  assert(await dialog(a).getByRole("button",{name:"Guardar nombre"}).isDisabled());
  assert.equal(await a.evaluate(async id=>(await reg.consultarMetadatos(id)).identidad.nombre,id),"Nuevo");
  await press(dialog(a).getByRole("button",{name:"Cancelar"}));await dialog(a).waitFor({state:"hidden"});
  await press(mov(a,"Nuevo"));
  assert.match(await dialog(a).innerText(),/Es reversible.*no se borrarán archivos, claves ni APK/);
  if(!touch)await a.keyboard.press("Escape");else await press(dialog(a).getByRole("button",{name:"Cancelar"}));
  await dialog(a).waitFor({state:"hidden"});
  assert.equal(await a.evaluate(async id=>(await reg.consultarMetadatos(id)).papelera,id),false);
  await press(mov(a,"Nuevo"));await a.evaluate(()=>carrera.armar=true);
  await press(dialog(a).getByRole("button",{name:"Mover a papelera",exact:true}));
  await completarLecturasSolapadas(a);
  const restaurar=a.getByRole("button",{name:"Restaurar Nuevo"});
  await restaurar.waitFor();await a.waitForFunction(()=>document.activeElement?.dataset?.accion==="restaurar");
  assert.equal(await a.getByRole("link",{name:"Nuevo",exact:true}).count(),0);
  assert.equal(await a.evaluate(async id=>(await reg.consultarMetadatos(id)).papelera,id),true);
  await assert.rejects(c.evaluate(id=>reg.seleccionar(id,2),id),/papelera/);
  await a.reload();await a.waitForFunction(()=>!!window.panel);
  await press(a.locator("summary"));await restaurar.waitFor();
  await press(restaurar);assert.match(await dialog(a).innerText(),/Restaurar «Nuevo»/);
  await a.evaluate(()=>carrera.armar=true);
  await press(dialog(a).getByRole("button",{name:"Restaurar",exact:true}));
  await completarLecturasSolapadas(a);
  await ren(a,"Nuevo").waitFor();await a.waitForFunction(()=>document.activeElement?.dataset?.accion==="abrir");
  assert.equal(await a.evaluate(async id=>{const x=await reg.seleccionar(id,2);return new TextDecoder().decode((await x.host.leerDocumento("res/raw/origen.txt")).datos);},id),"fuente intacta");
  assert.equal(await a.evaluate(async id=>(await reg.consultarMetadatos(id)).revision,id),3);
  if(dist){
    // The same test-only provider already used by the editor regression:
    // follow the real link into editor-copia.html, not a mock page.
    const [editor]=await Promise.all([ctx.waitForEvent("page"),press(a.getByRole("link",{name:"Nuevo",exact:true}))]);
    await editor.locator("#texto").waitFor({state:"visible"});
    assert.equal(await editor.locator("#titulo").textContent(),"Nuevo");
    await editor.locator("#archivos").selectOption("res/raw/origen.txt");
    await editor.waitForFunction(()=>document.querySelector("#texto").value==="fuente intacta");
    await editor.close();
  }
  const overflow=await a.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);assert(overflow<=1,"Overflow "+overflow);
  await a.evaluate(()=>panel.dispose());assert.equal(await a.locator(".metadatos-fixture").count(),0);
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log("PASS fixture panel: CAS stale, rename, trash cancel/confirm, restore after reload, focus and width; touch="+touch);
 }finally{await b?.close();await new Promise(r=>s.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
