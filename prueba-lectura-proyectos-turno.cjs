const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,extname,sep}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const dist=await realpath(process.argv[2]),prefijo="/apkc-studio/";
 const mimes={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const servidor=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://127.0.0.1").pathname;
  if(!path.startsWith(prefijo))return res.writeHead(404).end();
  const f=resolve(dist,path.slice(prefijo.length)||"index.html");if(!f.startsWith(dist+sep))return res.writeHead(404).end();
  try{const bytes=await readFile(f);res.writeHead(200,{"Content-Type":mimes[extname(f)]||"application/octet-stream","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(bytes);}
  catch{if(!res.headersSent)res.writeHead(404);res.end();}
 });
 await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
 let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const movil=!!process.env.APKC_PRUEBA_TACTIL,context=await browser.newContext(movil?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
  const url="http://127.0.0.1:"+servidor.address().port+prefijo;
  await context.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await context.addInitScript(()=>{
   const getAll=IDBObjectStore.prototype.getAll;
   window.lecturasProyectos=0;
   IDBObjectStore.prototype.getAll=function(...args){
    if(this.name==="proyectos"&&this.transaction.db.name==="apkc-studio-proyectos-editables"&&this.transaction.mode==="readonly")window.lecturasProyectos++;
    return getAll.apply(this,args);
   };
  });
  const p=await context.newPage();await p.goto(url);
  await p.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
  await p.getByText("Aquí aparecerán los proyectos que crees, importes o prepares para editar.",{exact:true}).waitFor();
  const id=await p.evaluate(async()=>{
   const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
   return (await crearProyectoEditablePlantilla({nombre:"Proyecto inicial",paquete:"com.ejemplo.turno",plantilla:"hola",api:34})).identidad.id;
  });
  await p.evaluate(()=>dispatchEvent(new Event("focus")));
  const inicio=p.locator("#proyectos-activos a").filter({hasText:"Proyecto inicial"});
  await inicio.waitFor();
  const boton=p.locator(movil?"#proyectos-abrir-movil":"#proyectos-abrir-barra");
  if(movil)await boton.tap();else await boton.click();
  const selector=p.locator("#selector-proyectos-lista a").filter({hasText:"Proyecto inicial"});
  await selector.waitFor();
  await p.waitForTimeout(300);
  const esperado=process.env.APKC_BASELINE==="1"?2:1;
  async function refrescar(){
   await p.evaluate(()=>{lecturasProyectos=0;dispatchEvent(new Event("focus"));});
   await p.waitForFunction(n=>lecturasProyectos>=n,esperado);
   await p.waitForTimeout(150);
   return p.evaluate(()=>lecturasProyectos);
  }
  const primera=await refrescar();
  const otra=await context.newPage();await otra.goto(url);
  await otra.evaluate(async id=>{
   const {renombrarProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
   await renombrarProyectoEditable(id,"Proyecto renombrado","Proyecto inicial");
  },id);
  await otra.close();await p.bringToFront();
  await p.waitForTimeout(200);
  const segunda=await refrescar();
  const nuevoInicio=p.locator("#proyectos-activos a").filter({hasText:"Proyecto renombrado"});
  const nuevoSelector=p.locator("#selector-proyectos-lista a").filter({hasText:"Proyecto renombrado"});
  await nuevoInicio.waitFor();await nuevoSelector.waitFor();
  assert.equal(await nuevoInicio.getAttribute("href"),"./editor-copia.html#"+id);
  assert.equal(await nuevoSelector.getAttribute("href"),"./editor-copia.html#"+id);
  assert.equal(await inicio.count(),0);assert.equal(await selector.count(),0);
  assert.deepEqual([primera,segunda],[esperado,esperado]);
  console.log(JSON.stringify({lecturaInicial:primera,trasRenombre:segunda,movil}));
  console.log(process.env.APKC_BASELINE==="1"?"BASELINE: Inicio y selector duplican lectura IDB real por turno":"PASS: Inicio y selector comparten lectura IDB real por turno y muestran nombre fresco tras cambio en otra ventana");
 }finally{await browser?.close();await new Promise(r=>servidor.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
