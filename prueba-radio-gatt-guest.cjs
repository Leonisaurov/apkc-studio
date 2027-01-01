const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile,realpath,mkdtemp,rm}=require("node:fs/promises"),{resolve,extname,sep,join}=require("node:path");
const {tmpdir}=require("node:os");
const playwright=require("playwright");
const motor=process.env.APKC_BROWSER||"firefox";
(async()=>{
const root=await realpath(process.env.APKC_SITE),fixtures={};
const fixtureDir=await realpath(process.env.APKC_GUEST_FIXTURES);
for(const p of ["server","client"])fixtures[p]=await readFile(resolve(fixtureDir,p,"build/app.apk"));
const headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp",
"Content-Security-Policy":"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'self'"};
const mime={".js":"text/javascript",".mjs":"text/javascript",".wasm":"application/wasm",".json":"application/json",".html":"text/html",".css":"text/css",".apk":"application/vnd.android.package-archive",".gz":"application/gzip"};
const server=createServer(async(req,res)=>{
 const u=new URL(req.url,"http://localhost"); const p=u.pathname.slice(1);
 if(!p)return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Two Android guests, radio virtual</title>");
 const m=/^(server|client)\.apk$/.exec(p);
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
  browser=await playwright[motor].launch({headless:true,...(process.env.APKC_BROWSER_PATH?{executablePath:process.env.APKC_BROWSER_PATH}:{})});context=await browser.newContext();
 }
 console.log("launched");const p=await context.newPage();const errores=[];
 p.on("pageerror",e=>{errores.push(e.message);console.error("pageerror",e.message)});
 p.on("console",m=>console.log("browser:",m.text().slice(0,800)));
 console.log("goto");await p.goto("http://127.0.0.1:"+server.address().port+"/");
 console.log("page loaded");
 for(const scenario of ["success","unbonded","scan-denied","connect-denied","advertise-denied","revoked","timeout"]){
 const result=await p.evaluate(async(scenario)=>{
  const {crearRadioBluetoothVirtual}=await import("/bluetooth-radio-virtual.mjs");
  const {abrirHospedadorCopia}=await import("/hospedador-copia.mjs");
  const {crearTransporteAndroidStudio}=await import("/android-transporte-studio.mjs");
  const {modeloDeSalida}=await import("/vista-previa.js");
  if(!crossOriginIsolated||typeof navigator.storage?.getDirectory!=="function")throw Error("OPFS/aislamiento no disponible");
  const radio=crearRadioBluetoothVirtual({gatt:true,plazoGattMs:scenario==="timeout"?250:5000}),root=await navigator.storage.getDirectory();
  const permisos={scan:true,connect:true,advertise:true},creados=[],rpc=[];
  async function preparar(role,fixture=role,grants=permisos,visible=true){ console.log("prepare "+role);
    const dir=await root.getDirectoryHandle(scenario+"-"+role,{create:true});
    const file=await dir.getFileHandle("app.apk",{create:true});
    const data=await(await fetch("/"+fixture+".apk")).arrayBuffer(),w=await file.createWritable();
    await w.write(data);await w.close();
    const h=abrirHospedadorCopia({android:true}),{port1,port2}=new MessageChannel();
    port1.addEventListener("message",({data})=>{
      if(data?.op?.startsWith("gatt")&&rpc.length<512)rpc.push([role,data.op,data.tipo??null]);
    });
    const titular=radio.registrar({port:port1,nombre:role,radio:true,visible,permisos:grants});
    const t=crearTransporteAndroidStudio({enviar:h.enviar,modeloDeSalida,relojGatt:true});
    const signal=new AbortController().signal;
    creados.push({h,t,role,titular,signal});
    await h.montarRadio(port2,()=>titular.cerrar());console.log("mounted "+role);
    await h.enviar({tipo:"raiz",raiz:dir});console.log("root "+role);
    return creados.at(-1);
  }
  try{
   const a=await preparar("server","server",{...permisos,advertise:scenario!=="advertise-denied"}),
     b=await preparar("client","client",{...permisos,scan:scenario!=="scan-denied",connect:scenario!=="connect-denied"});
   radio.establecerProximidad(a.titular,b.titular);
   if(scenario!=="unbonded"&&scenario!=="connect-denied")radio.vincular(a.titular,b.titular);
   const abrir=x=>x.t.abrir({sesion:x.role,referencia:{ruta:"/app.apk"},signal:x.signal});
   const tick=x=>x.t.orden({sesion:x.role,accion:"avanzar-gatt",datos:{ms:100},signal:x.signal});
   let ma=await abrir(a),mb=await abrir(b);
   const trace=[];let interrupted=false;
   for(let i=0;i<40;i++){
     if(["revoked","timeout"].includes(scenario)){
       // Check at the start and after each client tick, before another
       // server callback can consume the actual pending read.
       if(!interrupted&&radio.estado().pendientesGatt!==1){ma=await tick(a);mb=await tick(b);}
       if(!interrupted&&radio.estado().pendientesGatt===1){
         interrupted=true;
         if(scenario==="revoked")radio.desvincular(a.titular,b.titular);
         else await new Promise(r=>setTimeout(r,400));
       }
       if(interrupted)mb=await tick(b);
     }else [ma,mb]=await Promise.all([tick(a),tick(b)]);
     const get=m=>JSON.stringify(m).match(/GATT (SERVER|CLIENT) [^"\\]*/g)?.at(-1)||"sin estado";
     const step=[get(ma),get(mb)];if(JSON.stringify(step)!==JSON.stringify(trace.at(-1))){trace.push(step);console.log("GATT trace",JSON.stringify(step));}
     if(step[1].includes("GATT CLIENT FINAL 7 0 255")||/GATT CLIENT (CONNECT REJECTED|CONNECT DENIED|SCAN DENIED|READ ERROR)/.test(step[1]))break;
   }
   const estado=radio.estado();
   await Promise.all([a.t.cerrar({sesion:a.role}),b.t.cerrar({sesion:b.role})]);
   for(const x of creados)x.h.cerrar();radio.cerrar();
   return {a:JSON.stringify(ma),b:JSON.stringify(mb),trace,estado,rpc,interrupted,final:radio.estado()};
  }finally{for(const x of creados)x.h.cerrar();radio.cerrar();}
 },scenario);
 console.log("FINAL",scenario,JSON.stringify(result.trace));
 if(scenario==="success"){
 if(!result.b.includes("GATT CLIENT FINAL 7 0 255"))console.log("GATT diagnostics",JSON.stringify({server:JSON.parse(result.a).ejecucion,client:JSON.parse(result.b).ejecucion,rpc:result.rpc,estado:result.estado}));
 assert.match(result.a,/GATT SERVER READ 1/);
 assert.match(result.b,/GATT CLIENT FINAL 7 0 255/);
 assert.match(result.a,/GATT SERVER WRITE 1 7 0 255/);
 assert.equal(result.estado.enlacesGatt,0,"client close did not release GATT link");
 assert.equal(result.estado.pendientesGatt,0,"GATT request leaked");
 console.log("PASS real signed BLE guest pair read/write/reread",motor);
 }else{
   assert.doesNotMatch(result.b,/GATT CLIENT FINAL/);
   assert.doesNotMatch(result.a,/GATT SERVER WRITE 1/);
   if(scenario==="unbonded"){assert.match(result.b,/GATT CLIENT CONNECT REJECTED/);assert.ok(result.rpc.some(([role,op])=>role==="client"&&op==="gattConectar"));}
   if(scenario==="scan-denied"){assert.match(result.b,/GATT CLIENT SCAN DENIED/);assert.ok(!result.rpc.some(([role,op])=>role==="client"&&op==="gattDescubrir"));}
   if(scenario==="connect-denied"){assert.match(result.b,/GATT CLIENT CONNECT DENIED/);assert.ok(!result.rpc.some(([role,op])=>role==="client"&&op==="gattConectar"));}
   if(scenario==="advertise-denied"){assert.match(result.a,/GATT SERVER ADVERTISE DENIED/);assert.match(result.b,/GATT CLIENT SCANNING/);assert.ok(!result.rpc.some(([role,op])=>role==="server"&&op==="gattAnunciar"));}
   if(["revoked","timeout"].includes(scenario)){assert.equal(result.interrupted,true);assert.match(result.b,/GATT CLIENT READ ERROR 257/);}
   assert.equal(result.estado.enlacesGatt,0,"negative scenario leaked link "+scenario);
   assert.equal(result.estado.pendientesGatt,0,"negative scenario leaked request "+scenario);
   console.log("PASS real signed BLE negative",scenario,motor);
 }
 assert.deepEqual(result.final,{dispositivos:0,enlaces:0,enlacesGatt:0,pendientesGatt:0});
 assert.deepEqual(errores,[]);
 }
}finally{try{await context?.close();await browser?.close();}finally{await new Promise(r=>server.close(r));if(perfil)await rm(perfil,{recursive:true,force:true});}}
})().catch(e=>{console.error(e);process.exitCode=1;});
