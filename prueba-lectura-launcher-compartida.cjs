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
  await context.addInitScript(()=>{
    const original=Worker.prototype.postMessage;
    window.lecturasLauncher=[];
    Worker.prototype.postMessage=function(m,...args){
      if(m?.tipo==="leer" && typeof m.ruta==="string" && m.ruta.startsWith("/sdk/instaladas/"))window.lecturasLauncher.push(m.ruta);
      return original.call(this,m,...args);
    };
  });
  const p=await context.newPage();
  await p.goto(url);
  await p.waitForFunction(()=>navigator.serviceWorker.controller && window.LAUNCHER && localStorage.getItem("apkc-studio/instaladas/sesion")==="v2:compartido");
  const fixture=[...await readFile(process.argv[3])];
  const registrar=async (nombre,bytes=fixture)=>p.evaluate(async({nombre,fixture})=>{
    const {registrar}=await import("./instaladas.js");
    const {hospedador}=await import("./pestana.js");
    const {SESION_INSTALADAS,conBloqueoInstaladas}=await import("./instaladas-sesion.js");
    return (await registrar({hospedador,sesion:SESION_INSTALADAS(),conBloqueo:conBloqueoInstaladas,
      bytes:new Uint8Array(fixture),modelo:{paquete:"com.ejemplo."+nombre,actividad:".MainActivity",nombre},archivo:nombre+".apk"})).ficha.ruta;
  },{nombre,fixture:bytes});
  const ruta=await registrar("fixture");
  await p.reload();
  const ambos=async n=>p.waitForFunction(n=>["apps-lista","lado-apps-lista"].every(id=>document.getElementById(id)?.querySelectorAll(".apps-abrir").length===n),n);
  await ambos(1);
  await p.waitForTimeout(300);
  const arranque=await p.evaluate(ruta=>lecturasLauncher.filter(r=>r===ruta).length,ruta);
  await p.evaluate(()=>{lecturasLauncher.length=0;});
  await p.evaluate(async()=>{await Promise.all([LAUNCHER.actualizar(),LAUNCHER_LADO.actualizar()]);});
  const refresco=await p.evaluate(ruta=>lecturasLauncher.filter(r=>r===ruta).length,ruta);
  const otra=await registrar("otra");
  await p.evaluate(async()=>{await Promise.all([LAUNCHER.actualizar(),LAUNCHER_LADO.actualizar()]);});
  await ambos(2);
  await p.evaluate(()=>{lecturasLauncher.length=0;});
  await p.evaluate(async()=>{await Promise.all([LAUNCHER.actualizar(),LAUNCHER_LADO.actualizar()]);});
  const siguientes=await p.evaluate(([a,b])=>lecturasLauncher.filter(r=>r===a||r===b).length,[ruta,otra]);
  // Same package, different authored APK: the old path must not be reused.
  const sustituto=[...await readFile(process.argv[4])];
  const cambiado=await registrar("fixture",sustituto);
  assert.notEqual(cambiado,ruta);
  await p.evaluate(()=>{lecturasLauncher.length=0;});
  await p.evaluate(async()=>{await Promise.all([LAUNCHER.actualizar(),LAUNCHER_LADO.actualizar()]);});
  await ambos(2);
  const reemplazo=await p.evaluate(([vieja,nueva])=>({
    anterior:lecturasLauncher.filter(r=>r===vieja).length,
    nueva:lecturasLauncher.filter(r=>r===nueva).length,
    fichas:["apps-lista","lado-apps-lista"].map(id=>document.getElementById(id).querySelector('.apps-abrir[data-paquete="com.ejemplo.fixture"]').dataset.sha)
  }),[ruta,cambiado]);
  const sha=require("node:crypto").createHash("sha256").update(Buffer.from(sustituto)).digest("hex");
  assert.deepEqual(reemplazo.fichas,[sha,sha]);assert.equal(reemplazo.anterior,0);
  assert.equal(reemplazo.nueva,process.env.APKC_BASELINE==="1"?2:1);
  console.log(JSON.stringify({arranque,refresco,siguientes,reemplazo:{anterior:reemplazo.anterior,nueva:reemplazo.nueva},bytesFixture:fixture.length}));
  if(process.env.APKC_BASELINE!=="1"){assert.equal(arranque,1);assert.equal(refresco,1);assert.equal(siguientes,2);}
  else {assert.equal(arranque,2);assert.equal(refresco,2);assert.equal(siguientes,4);}
  console.log("PASS: both launchers repaint fresh data; actual worker APK reads measured");

 }finally{await browser?.close();await new Promise(r=>servidor.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
