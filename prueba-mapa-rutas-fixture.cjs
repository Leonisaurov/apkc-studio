const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const allowed=new Set(["mapa-rutas-fixture.mjs","proyecto.js","app.js"]);
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1);
   if(!rel)return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>Mapa fixture</title>");
   if(!allowed.has(rel))return res.writeHead(404).end();
   res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(resolve(__dirname,rel)));
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port,externas=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
   const a=await ctx.newPage(),b=await ctx.newPage(),p="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
   const setup=async page=>{
     await page.goto(url);
     await page.evaluate(async p=>{
       window.m=await import("/mapa-rutas-fixture.mjs");window.zip=await import("/proyecto.js");
       window.host=m.crearAlmacenMapaFixture(p);
       window.enc=s=>new TextEncoder().encode(s);
       window.view=async()=>{
         const state=await host.leer();
         const entradas=m.entradasZipMapaFixture(state);
         const leidas=await zip.leerZip(zip.zipDelArbol(entradas));
         return {revision:state.revision,files:state.filas.map(f=>[f.ruta,f.fisica,[...f.datos]]),zip:leidas.map(f=>[f.ruta,[...(f.datos??[])]])};
       };
       window.tryChange=async(r,s)=>{try{await host.cambiar(r,s);return "ok";}catch(e){return e.message;}};
     },p);
   };
   await setup(a);await setup(b);
   await a.evaluate(()=>host.inicializar([["AndroidManifest.xml",enc("<manifest/>")],["res/raw/nota.txt",enc("contenido")],["res/raw/otro.txt",enc("contenido")]]));
   const initial=await a.evaluate(()=>view());
   assert.deepEqual(await b.evaluate(()=>view()),initial);
   const source=initial.files.find(f=>f[0].endsWith("nota.txt"));
   const rename={tipo:"renombrar",origen:"res/raw/nota.txt",destino:"res/raw/nueva.txt"};
   assert.match(await a.evaluate(()=>tryChange(0,{tipo:"renombrar",origen:"res/raw/nota.txt",destino:"res/raw/otro.txt"})),/ocupado/);
   assert.deepEqual(await b.evaluate(()=>view()),initial);
   const race=await Promise.all([a.evaluate(s=>tryChange(0,s),rename),b.evaluate(s=>tryChange(0,s),rename)]);
   assert.equal(race.filter(s=>s==="ok").length,1);assert.equal(race.filter(s=>/obsoleta/.test(s)).length,1);
   const changed=await b.evaluate(()=>view());
   assert.deepEqual(await b.evaluate(async s=>{
     const state=await host.leer(),f=m.resolverMapaFixture(state,s.destino);
     return [m.resolverMapaFixture(state,s.origen),f.ruta,f.fisica,[...f.datos]];
   },rename),[null,rename.destino,source[1],source[2]]);
   assert.equal(changed.revision,1);
   assert.deepEqual(changed.files.find(f=>f[0]===rename.destino),[rename.destino,source[1],source[2]]);
   assert(!changed.zip.some(f=>f[0]===rename.origen));
   assert.deepEqual(changed.zip.find(f=>f[0]===rename.destino),[rename.destino,source[2]]);
   assert.deepEqual(changed.zip.find(f=>f[0]==="AndroidManifest.xml"),initial.zip.find(f=>f[0]==="AndroidManifest.xml"));
   assert.match(await a.evaluate(()=>tryChange(0,{tipo:"revertir"})),/obsoleta/);
   assert.equal(await b.evaluate(()=>tryChange(1,{tipo:"revertir"})),"ok");
   const reverted=await a.evaluate(()=>view());assert.equal(reverted.revision,2);assert.deepEqual(reverted.files,initial.files);assert.deepEqual(reverted.zip,initial.zip);
   assert.equal(await a.evaluate(s=>tryChange(2,s),rename),"ok");
   await a.close(); // recover committed map from independent window
   const c=await ctx.newPage();await setup(c);
   assert.equal((await c.evaluate(()=>view())).revision,3);
   const write={tipo:"escribir",origen:rename.destino,fisica:source[1]};
   const attempt=async(physical,before)=>c.evaluate(({write,physical,before})=>tryChange(3,{...write,fisica:physical,antes:enc(before),datos:enc("edición")}),{write,physical,before});
   assert.match(await attempt("objetos/00000000-0000-4000-8000-000000000000","contenido"),/Conflicto/);
   assert.match(await attempt(source[1],"CONtenido"),/Conflicto/);
   assert.equal(await attempt(source[1],"contenido"),"ok");
   assert.match(await b.evaluate(()=>tryChange(4,{tipo:"revertir"})),/no hay renombre/i);
   const final=await b.evaluate(()=>view());
   assert.deepEqual(final.files.find(f=>f[0]===rename.destino),[rename.destino,source[1],[...Buffer.from("edición")]]);
   assert.deepEqual(final.files.find(f=>f[0]==="res/raw/otro.txt"),initial.files.find(f=>f[0]==="res/raw/otro.txt"));
   assert.deepEqual(final.zip.find(f=>f[0]===rename.destino),[rename.destino,[...Buffer.from("edición")]]);
   assert.deepEqual(externas,[]);
   console.log("PASS mapa fixture: CAS 2 ventanas, destino idéntico vetado, identidad estable, ZIP real manifiesto/entradas, rollback monotónico, cierre de ventana, conflicto y edición; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
