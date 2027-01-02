const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile,realpath,mkdtemp,rm}=require("node:fs/promises"),{resolve,extname,sep,join}=require("node:path");
const {tmpdir}=require("node:os");
const playwright=require("playwright");
const motor=process.env.APKC_BROWSER||"firefox";
(async()=>{
const root=await realpath(process.env.APKC_SITE),fixtures={};
const fixtureDir=await realpath(process.env.APKC_GUEST_FIXTURES);
for(const p of ["server","client","denied","scanner","scan-denied"])fixtures[p]=await readFile(resolve(fixtureDir,p,"build/app.apk"));
const headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp",
"Content-Security-Policy":"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'self'"};
const mime={".js":"text/javascript",".mjs":"text/javascript",".wasm":"application/wasm",".json":"application/json",".html":"text/html",".css":"text/css",".apk":"application/vnd.android.package-archive",".gz":"application/gzip"};
const server=createServer(async(req,res)=>{
 const u=new URL(req.url,"http://localhost"); const p=u.pathname.slice(1);
 if(!p)return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Two Android guests, radio virtual</title>");
 const m=/^(server|client|denied|scanner|scan-denied)\.apk$/.exec(p);
 if(m)return res.writeHead(200,{...headers,"Content-Type":mime[".apk"]}).end(fixtures[m[1]]);
 const f=resolve(root,p);if(!f.startsWith(root+sep))return res.writeHead(403).end();
 try{const b=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(b);}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
let browser,context,perfil;
try{
 console.log("launch");
 if(motor==="webkit"){
  perfil=await mkdtemp(join(tmpdir(),"apkc-radio-guest-webkit-"));
  context=await playwright.webkit.launchPersistentContext(perfil,{headless:true});
 }else{
  browser=await playwright[motor].launch({headless:true});context=await browser.newContext();
 }
 console.log("launched");const p=await context.newPage();const errores=[];
 p.on("pageerror",e=>{errores.push(e.message);console.error("pageerror",e.message)});
 p.on("console",m=>console.log("browser:",m.text().slice(0,800)));
 console.log("goto");await p.goto("http://127.0.0.1:"+server.address().port+"/");
 console.log("page loaded");const result=await p.evaluate(async()=>{
  const {crearRadioBluetoothVirtual}=await import("/bluetooth-radio-virtual.mjs");
  const {abrirHospedadorCopia}=await import("/hospedador-copia.mjs");
  const {crearTransporteAndroidStudio}=await import("/android-transporte-studio.mjs");
  const {modeloDeSalida}=await import("/vista-previa.js");
  if(!crossOriginIsolated||typeof navigator.storage?.getDirectory!=="function")throw Error("OPFS/aislamiento no disponible");
  const radio=crearRadioBluetoothVirtual(),root=await navigator.storage.getDirectory();
  const permisos={scan:true,connect:true,advertise:true},creados=[];
  async function preparar(role,fixture=role,grants=permisos,visible=true){ console.log("prepare "+role);
    const dir=await root.getDirectoryHandle(role,{create:true});
    const file=await dir.getFileHandle("app.apk",{create:true});
    const data=await(await fetch("/"+fixture+".apk")).arrayBuffer(),w=await file.createWritable();
    await w.write(data);await w.close();
    const h=abrirHospedadorCopia({android:true}),{port1,port2}=new MessageChannel();
    const titular=radio.registrar({port:port1,nombre:role,radio:true,visible,permisos:grants});
    const t=crearTransporteAndroidStudio({enviar:h.enviar,modeloDeSalida});
    const signal=new AbortController().signal;
    creados.push({h,t,role,titular,signal});
    await h.montarRadio(port2,()=>titular.cerrar());console.log("mounted "+role);
    await h.enviar({tipo:"raiz",raiz:dir});console.log("root "+role);
    return creados.at(-1);
  }
  try{
   const a=await preparar("server"),b=await preparar("client");
   radio.establecerProximidad(a.titular,b.titular);radio.vincular(a.titular,b.titular);
   const abrir=x=>x.t.abrir({sesion:x.role,referencia:{ruta:"/app.apk"},signal:x.signal});
   const modeloA=await abrir(a);console.log("server opened");
   const modeloB=await abrir(b);console.log("client opened");
   const pulsar=x=>x.t.orden({sesion:x.role,accion:"pulsar",datos:{vista:"id/action"},signal:x.signal});
   const a2=await pulsar(a);console.log("server click complete");
   const b2=await pulsar(b);console.log("client click complete"); a.h.cerrar(); b.h.cerrar();
   const den=await preparar("denied");
   const d=await abrir(den);console.log("manifest denial complete");den.h.cerrar();
   const hostDen=await preparar("host-denied","server",{scan:true,connect:false,advertise:true});
   const hd=await abrir(hostDen);console.log("host denial complete");hostDen.h.cerrar();
   const before=radio.estado();
   const a3=await preparar("revoked-server","server"),b3=await preparar("revoked-client","client");
   radio.establecerProximidad(a3.titular,b3.titular);radio.vincular(a3.titular,b3.titular);
   await abrir(a3);console.log("revocation server opened");await abrir(b3);console.log("revocation client opened");await pulsar(a3);
   b3.titular.configurar({radio:true,visible:true,permisos:{scan:true,connect:false,advertise:true}});
   const revoked=await pulsar(b3);console.log("revocation complete");
   a3.h.cerrar();b3.h.cerrar();
   const visible=await preparar("visible-peer","server"),oculto=await preparar("hidden-peer","server",permisos,false);
   // Neither peer is bonded: discovery comes from visibility, not paired-device lists.
   const scan=await preparar("scanner"),inicialScan=await abrir(scan);
   console.log("scan opened");const cancelScan=await pulsar(scan);const unregisterScan=await pulsar(scan);
   scan.h.cerrar();
   const deniedScan=await preparar("scan-denied");const deniedScanModel=await abrir(deniedScan);deniedScan.h.cerrar();
   const hostScan=await preparar("host-scan-denied","scanner",{scan:false,connect:true,advertise:true});
   const hostScanModel=await abrir(hostScan);hostScan.h.cerrar();
   visible.h.cerrar();oculto.h.cerrar();
   return {a:JSON.stringify(modeloA),b:JSON.stringify(modeloB),a2:JSON.stringify(a2),b2:JSON.stringify(b2),den:JSON.stringify(d),hostDen:JSON.stringify(hd),before,revoked:JSON.stringify(revoked),scan:JSON.stringify(inicialScan),cancel:JSON.stringify(cancelScan),unregister:JSON.stringify(unregisterScan),scanDenied:JSON.stringify(deniedScanModel),hostScanDenied:JSON.stringify(hostScanModel),radio:radio.estado()};
  }finally{for(const x of creados)x.h.cerrar();radio.cerrar();}
 });
 const resumen={};for(const k of ["a","b","a2","b2","den","hostDen","revoked"])resumen[k]=Array.from(result[k].matchAll(/(?:SERVER|CLIENT) (?:LISTEN|SENT|RX|ERROR)[^"\\]*/g)).at(-1)?.[0]; console.log("FINAL",JSON.stringify(resumen));
 assert.match(result.a,/SERVER LISTEN 1/);assert.match(result.b,/CLIENT SENT 1/);
 assert.match(result.a2,/SERVER RX 3 0 127 255/);assert.match(result.b2,/CLIENT RX 3 13 0 254 EOF -1 AVAILABLE 3/);
 assert.match(result.den,/SERVER ERROR Bluetooth CONNECT no concedido/);
 assert.match(result.hostDen,/SERVER ERROR Bluetooth CONNECT no concedido/);
 assert.match(result.revoked,/CLIENT ERROR Bluetooth virtual: permiso denegado/);
 for(const k of ["scan","cancel","unregister","scanDenied","hostScanDenied"])console.log(k,Array.from(result[k].matchAll(/SCAN [^"\\]*/g)).at(-1)?.[0]);
 assert.match(result.scan,/SCAN 1 1 1 visible-peer ACTIVE 0 WAS 1/);
 assert.match(result.cancel,/SCAN 1 1 2 visible-peer ACTIVE 0 WAS 1/);
 assert.match(result.unregister,/SCAN 1 1 2 visible-peer ACTIVE 1 WAS 1/);
 assert.match(result.scanDenied,/SCAN DENIED 0/);
 assert.match(result.hostScanDenied,/SCAN DENIED 0/);
 assert.equal(result.before.enlaces,0);assert.equal(result.radio.enlaces,0);
 assert.deepEqual(errores,[]);console.log("PASS guest actual signed APK pair RFCOMM both directions, EOF",motor);
}finally{try{await context?.close();await browser?.close();}finally{await new Promise(r=>server.close(r));if(perfil)await rm(perfil,{recursive:true,force:true});}}
})().catch(e=>{console.error(e);process.exitCode=1;});
