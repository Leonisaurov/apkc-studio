// Direct-source browser test, real OPFS/IDB. No external network or compiler.
const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile}=require("node:fs/promises"),
 {resolve,extname,sep}=require("node:path"),{createHash}=require("node:crypto"),{chromium}=require("playwright");
(async()=>{
 const sdk33=process.env.SDK33_ID||"apkc-33";assert.ok(["apkc-33","google-33"].includes(sdk33));
 const jars={apkc33:await readFile(process.env.SDK_JAR_33||process.env.APKC_JAR_33),google34:await readFile(process.env.GOOGLE_JAR_34)};
 const digest=x=>createHash("sha256").update(x).digest("hex");
 assert.equal(digest(jars.apkc33),sdk33==="apkc-33"?"4ec4068e5018acc9dd56530c34054422f2da68f70bdd9f594028f0946a83c5f0":"fd628aa21321859a9035c6aae4b084b7d3fdb3f230be5cd5ec76541e32f7c963");
 assert.equal(digest(jars.google34),"6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");
 const server=createServer(async(req,res)=>{
   const u=new URL(req.url,"http://127.0.0.1").pathname,p=resolve(__dirname,"."+u);
   const h={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(u==="/")return res.writeHead(200,{...h,"Content-Type":"text/html"}).end("<!doctype html><title>SDK options</title>");
   if(u==="/apkc33.jar"||u==="/google34.jar")return res.writeHead(200,h).end(jars[u.slice(1,-4)]);
   if(!p.startsWith(__dirname+sep)||![".js",".mjs"].includes(extname(p)))return res.writeHead(404).end();
   try{const b=await readFile(p);res.writeHead(200,{...h,"Content-Type":"text/javascript"}).end(b);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const ctx=await browser.newContext(process.env.TOUCH==="1"?{viewport:{width:360,height:640},isMobile:true,hasTouch:true}:{});
   const url="http://127.0.0.1:"+server.address().port+"/";
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
   const a=await ctx.newPage(),b=await ctx.newPage();await Promise.all([a.goto(url),b.goto(url)]);
   const crear=(p,n,api)=>p.evaluate(async({n,api})=>(await import("./proyecto-editable-opfs.mjs")).crearProyectoEditablePlantilla({nombre:n,paquete:"com.example."+n.toLowerCase(),plantilla:"hola",api}),{n,api});
   const A=(await crear(a,"Alpha",33)).identidad.id,B=(await crear(b,"Beta",34)).identidad.id;
   const listar=(p,id)=>p.evaluate(async id=>{
     const m=await import("./proyecto-editable-opfs.mjs"),r=await m.listarOpcionesCompileSdkProyecto(id);
     return {resultado:r,ajuste:await m.leerAjustesCompileSdkProyecto(id),
       congelado:Object.isFrozen(r)&&Object.isFrozen(r.ajuste)&&Object.isFrozen(r.opciones)&&r.opciones.every(Object.isFrozen),
       huella:await (await import("./build-copia-opfs.mjs")).revisionGuardadaParaRun(id)};
   },id);
   const instalar=(p,id,url,corrupto=false)=>p.evaluate(async({id,url,corrupto})=>{
     const {CATALOGO_SDK:c}=await import("./catalogo-sdk.mjs");const f=c.porId(id);
     const bytes=new Uint8Array(await (await fetch(url)).arrayBuffer());if(corrupto)bytes[0]^=1;
     const partes=c.rutaCanonica(f).slice(1).split("/");let d=await navigator.storage.getDirectory();
     for(const x of partes.slice(0,-1))d=await d.getDirectoryHandle(x,{create:true});
     const w=await (await d.getFileHandle(partes.at(-1),{create:true})).createWritable();await w.write(bytes);await w.close();
   },{id,url,corrupto});
   const mapa=x=>Object.fromEntries(x.resultado.opciones.map(o=>[o.descriptorId,o]));
   const previo=await listar(a,A),otro=await listar(b,B);
   assert(previo.congelado&&otro.congelado);assert.deepEqual(previo.resultado.ajuste,previo.ajuste);
   assert.equal(mapa(previo)[sdk33].estado,"faltante");assert.equal(mapa(otro)[sdk33].estado,"incompatible");
   assert.equal(mapa(previo)["google-34"].estado,"faltante");
   assert(previo.resultado.opciones.every(o=>!o.seleccionable));
   await instalar(a,sdk33,"/apkc33.jar");await instalar(a,"google-34","/google34.jar",true);
   const corrupto=await listar(b,A),incompatible=await listar(a,B);
   assert.equal(mapa(corrupto)[sdk33].estado,"verificado");assert.equal(mapa(corrupto)[sdk33].seleccionable,true);
   assert.equal(mapa(corrupto)["google-34"].estado,"invalido");assert.equal(mapa(corrupto)["google-34"].seleccionable,false);
   assert.equal(mapa(incompatible)[sdk33].estado,"incompatible");assert.equal(mapa(incompatible)["google-34"].estado,"invalido");
   await instalar(b,"google-34","/google34.jar");
   const correcto=await listar(a,B);assert.equal(mapa(correcto)["google-34"].estado,"verificado");
   assert.equal(mapa(correcto)[sdk33].seleccionable,false);
   assert.equal(mapa(correcto)["google-34"].proveedor,"google");assert.equal(mapa(correcto)["google-34"].api,34);
   assert.equal(previo.huella,corrupto.huella);assert.equal(otro.huella,correcto.huella);
   assert.deepEqual(correcto.ajuste,otro.ajuste);assert.deepEqual(corrupto.ajuste,previo.ajuste);
   const resultado=await a.evaluate(async id=>{
     const m=await import("./proyecto-editable-opfs.mjs"),c=new AbortController();c.abort();
     try{await m.listarOpcionesCompileSdkProyecto(id,{signal:c.signal});return "incorrecto";}catch(e){return e.name;}
   },A);assert.equal(resultado,"AbortError");
   console.log("PASS real SDK option inventory: two UUIDs, frozen CAS, installed/missing/incompatible/corrupt, exact sources, abort");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
