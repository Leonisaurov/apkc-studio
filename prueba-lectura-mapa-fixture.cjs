const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const enc=s=>Buffer.from(s),sha=b=>createHash("sha256").update(b).digest("hex");
const files=[["AndroidManifest.xml",enc('<manifest package="com.ejemplo.mapa"/>')],["res/raw/a.txt",enc("mismo")],["res/raw/b.bin",Buffer.from([0,128,255])]];
function expected(name){
 const rows=[["AndroidManifest.xml",files[0][1]],["res",null],["res/raw",null],["res/raw/"+name,files[1][1]],["res/raw/b.bin",files[2][1]]].sort(([a],[b])=>a<b?-1:a>b?1:0);
 return sha(rows.map(([r,b])=>b===null?"d\t"+r+"\t0\t":"f\t"+r+"\t"+b.length+"\t"+sha(b)).join("\n"));
}
(async()=>{
 const allowed=new Set(["mapa-rutas-fixture.mjs","lectura-mapa-fixture.mjs","proyecto.js","app.js","almacen-proyectos.mjs","migracion-proyectos.mjs"]);
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1);
   if(!rel)return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>Captura mapa fixture</title>");
   if(!allowed.has(rel))return res.writeHead(404).end();
   res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(resolve(__dirname,rel)));
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port,externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
   const a=await ctx.newPage(),b=await ctx.newPage(),p="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
   for(const page of [a,b]){
     page.on("pageerror",e=>errores.push(e.message));
     await page.goto(url);
     await page.evaluate(async p=>{
       const m=await import("/mapa-rutas-fixture.mjs"),s=await import("/lectura-mapa-fixture.mjs"),i=await import("/almacen-proyectos.mjs");
       window.mig=await import("/migracion-proyectos.mjs");window.zip=await import("/proyecto.js");
       window.identidad=i.crearIdentidadProyecto({id:p,package:"com.ejemplo.mapa",nombre:"Fixture"});
       window.host=m.crearAlmacenMapaFixture(p);window.capture=()=>s.capturarLecturaMapaFixture(host,identidad);
       window.encodeZip=entradas=>[...zip.zipDelArbol(entradas)];
     },p);
   }
   await a.evaluate(f=>host.inicializar(f.map(([r,b])=>[r,new Uint8Array(b)])),files.map(([r,b])=>[r,[...b]]));
   // Begin canonical verification, deliberately pause after first file.
   await a.evaluate(async hash=>{
     window.old=await capture();
     window.paused=false;window.done=false;
     const fs={...old.fs,leer:async ruta=>{
       const bytes=await old.fs.leer(ruta);
       if(!window.paused){window.paused=true;await new Promise(r=>window.resume=r);}
       return bytes;
     }};
     window.task=mig.leerCopiaVerificada({fs,identidad,huella:hash}).then(x=>{window.done=true;return encodeZip(x);});
   },expected("a.txt"));
   await a.waitForFunction(()=>window.paused);
   assert.equal(await a.evaluate(()=>old.sigueVigente()),true);
   await b.evaluate(()=>host.cambiar(0,{tipo:"renombrar",origen:"res/raw/a.txt",destino:"res/raw/c.txt"}));
   assert.equal(await a.evaluate(()=>old.sigueVigente()),false);
   assert.equal(await a.evaluate(()=>window.done),false);
   await a.evaluate(()=>resume());
   const oldZip=await a.evaluate(()=>task);
   assert.equal(sha(Buffer.from(oldZip)),sha(Buffer.from(await a.evaluate(async h=>encodeZip(await old.fuentesVerificadas(h)),expected("a.txt")))));
   const newZip=await b.evaluate(async h=>{window.fresh=await capture();return encodeZip(await fresh.fuentesVerificadas(h));},expected("c.txt"));
   assert.notEqual(sha(Buffer.from(oldZip)),sha(Buffer.from(newZip)));
   const rows=await b.evaluate(async bytes=>(await zip.leerZip(new Uint8Array(bytes))).map(f=>[f.ruta,[...(f.datos??[])]]),newZip);
   assert(!rows.some(([r])=>r==="res/raw/a.txt"));
   assert.deepEqual(rows.find(([r])=>r==="res/raw/c.txt")[1],[...files[1][1]]);
   assert.deepEqual(rows.find(([r])=>r==="AndroidManifest.xml")[1],[...files[0][1]]);
   const oldRows=await a.evaluate(async bytes=>(await zip.leerZip(new Uint8Array(bytes))).map(f=>[f.ruta,[...(f.datos??[])]]),oldZip);
   assert.deepEqual(oldRows.find(([r])=>r==="res/raw/a.txt")[1],[...files[1][1]]);
   assert.equal(await b.evaluate(()=>fresh.sigueVigente()),true);
   await b.evaluate(()=>host.cambiar(1,{tipo:"revertir"}));
   assert.equal(await b.evaluate(()=>fresh.sigueVigente()),false);
   assert.equal(await a.evaluate(()=>old.sigueVigente()),false);
   assert.equal(sha(Buffer.from(await b.evaluate(async h=>encodeZip(await (await capture()).fuentesVerificadas(h)),expected("a.txt")))),sha(Buffer.from(oldZip)));
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({touch,oldZip:sha(Buffer.from(oldZip)),newZip:sha(Buffer.from(newZip)),oldVerified:expected("a.txt"),newVerified:expected("c.txt"),result:"PASS canonical snapshot under concurrent rename; monotonic ABA rejection"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
