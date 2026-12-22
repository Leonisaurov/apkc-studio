const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,extname,sep}=require("node:path");
const {chromium}=require("playwright");

(async()=>{
 const dist=await realpath(process.argv[2]), prefijo="/apkc-studio/";
 const mimes={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const servidor=createServer(async(req,res)=>{
  const pathname=new URL(req.url,"http://127.0.0.1").pathname;
  if(!pathname.startsWith(prefijo))return res.writeHead(404).end();
  const file=resolve(dist,pathname.slice(prefijo.length)||"index.html");
  if(!file.startsWith(dist+sep))return res.writeHead(404).end();
  try{const contenido=await readFile(file);res.writeHead(200,{"Content-Type":mimes[extname(file)]||"application/octet-stream","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(contenido);}
  catch{res.writeHead(404).end();}
 });
 await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
 let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const context=await browser.newContext(process.env.APKC_PRUEBA_TACTIL?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
  const url="http://127.0.0.1:"+servidor.address().port+prefijo;
  await context.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
  const a=await context.newPage(),b=await context.newPage();
  for(const p of [a,b]){
   await p.goto(url);await p.waitForFunction(()=>navigator.serviceWorker.controller && !!document.getElementById("cuota-almacenamiento"));
  }
  const id=await a.evaluate(async()=>{
   const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
   return (await crearProyectoEditablePlantilla({nombre:"Fixture cuota",paquete:"com.ejemplo.cuota",plantilla:"hola",api:34})).identidad.id;
  });
  async function bytes(p){return p.evaluate(async id=>{
   const {capturarFuentesGuardadas}=await import("./proyecto-editable-opfs.mjs");
   return (await capturarFuentesGuardadas(id)).entradas.map(([k,v])=>[k,[...v]]);
  },id);}
  const antes=await bytes(a);
  assert.equal(await b.evaluate(async()=>!!await caches.match(new URL("./cuota-almacenamiento.mjs",location.href))),true,"El módulo debe estar disponible sin red");
  await context.setOffline(true);
  await b.reload();
  await b.waitForFunction(()=>!!document.getElementById("cuota-almacenamiento"));
  await b.locator("#cuota-almacenamiento summary").click();
  await b.locator("#cuota-almacenamiento li").first().waitFor();
  assert.match(await b.locator("#cuota-almacenamiento").innerText(),/Cuota estimada|Estimated limit/);
  assert.match(await b.locator("#cuota-almacenamiento").innerText(),/Papelera|papelera|Trash/);
  await b.evaluate(()=>{const original=navigator.storage.estimate;navigator.storage.estimate=async()=>{throw new DOMException("fixture","QuotaExceededError");};window.restaurarEstimacion=()=>{navigator.storage.estimate=original;};});
  await b.locator("#cuota-almacenamiento button").click();
  await b.waitForFunction(()=>/Desconocido|Unknown/.test(document.querySelector("#cuota-almacenamiento li").textContent));
  assert.deepEqual(await bytes(a),antes);
  await b.evaluate(()=>window.restaurarEstimacion());
  await b.locator("#cuota-almacenamiento button").click();
  await b.waitForFunction(()=>!/Desconocido|Unknown/.test(document.querySelector("#cuota-almacenamiento li").textContent));
  assert.deepEqual(await bytes(b),antes);
  console.log("PASS: estimate real, error injected, refresh recovery and exact project sources preserved in two tabs");
 }finally{await browser?.close();await new Promise(r=>servidor.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
