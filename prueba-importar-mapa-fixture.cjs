// Integración de laboratorio: fixture IDB -> ZIP canónico -> nueva copia
// UUID por importador real -> opcionalmente BuildService real en paquete
// existente. Nunca conecta mapa lógico a producción.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const sha=b=>createHash("sha256").update(b).digest("hex");
const huella=files=>{
 const dirs=new Set,rows=files.map(([r,b])=>[r,Buffer.from(b)]);
 for(const [r] of rows){const p=r.split("/");for(let i=1;i<p.length;i++)dirs.add(p.slice(0,i).join("/"));}
 for(const d of dirs)rows.push([d,null]);
 return sha(rows.sort(([a],[b])=>a<b?-1:a>b?1:0).map(([r,b])=>b===null?"d\t"+r+"\t0\t":"f\t"+r+"\t"+b.length+"\t"+sha(b)).join("\n"));
};
(async()=>{
 const dist=await realpath(process.argv[2]),jar=process.env.GOOGLE_JAR_34?await readFile(process.env.GOOGLE_JAR_34):null;
 if(jar){assert.equal(jar.length,26361808);assert.equal(sha(jar),"6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");}
 const prefix="/apkc-studio/",overlays=new Set(["mapa-rutas-fixture.mjs","lectura-mapa-fixture.mjs"]);
 const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".wasm":"application/wasm",".json":"application/json",".css":"text/css"};
 const server=createServer(async(req,res)=>{
   const path=new URL(req.url,"http://localhost").pathname;
   if(!path.startsWith(prefix))return res.writeHead(404).end();
   const rel=path.slice(prefix.length),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="fixture-mapa.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Mapa a copia UUID</title>");
   if(jar&&rel==="fixture-google34.jar")return res.writeHead(200,headers).end(jar);
   const base=overlays.has(rel)?__dirname:dist,f=resolve(base,rel);
   if(!f.startsWith(base+sep))return res.writeHead(404).end();
   try{res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(await readFile(f));}
   catch{if(!res.headersSent)res.writeHead(404).end();else res.end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port+prefix,externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   const a=await ctx.newPage(),b=await ctx.newPage(),pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
   for(const p of [a,b]){
     p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"fixture-mapa.html");
     await p.evaluate(async pid=>{
       window.m=await import("./mapa-rutas-fixture.mjs");window.s=await import("./lectura-mapa-fixture.mjs");
       window.i=await import("./almacen-proyectos.mjs");window.app=await import("./app.js");window.z=await import("./proyecto.js");
       window.pj=await import("./proyecto-editable-opfs.mjs");window.e=await import("./exportar-copia-opfs.mjs");
       window.identidad=i.crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture mapa",build:{minSdk:21,targetSdk:34,compileSdk:34}});
       window.host=m.crearAlmacenMapaFixture(pid);window.capture=()=>s.capturarLecturaMapaFixture(host,identidad);
       window.files=async result=>(await z.leerZip(result)).filter(x=>!x.dir).map(x=>[x.ruta,[...(x.datos??[])]]);
       window.digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
       window.importar=async(snap,hash,nombre)=>{
         const entradas=await snap.fuentesVerificadas(hash),zip=z.zipDelArbol(entradas);
         const r=await pj.importarProyectoEditableZip(new Blob([zip],{type:"application/zip"}),{nombre,api:34});
         const id=r.identidad.id;
         const exportado=await e.exportarCopiaGuardada(id);
         return {id,bytesZip:await digest(zip),files:await files(exportado.bytes),origen:await files(zip)};
       };
     },pid);
   }
   const files=await a.evaluate(async()=>{
     const {files}=app.buildProject({name:"Fixture mapa",package:"com.ejemplo.mapa",template:"hola",minsdk:"21",targetsdk:"34"});
     // Fixture excludes the generated dotfile; no empty dirs in map v1.
     delete files[".gitignore"];
     files["res/raw/a.txt"]="archivo de recurso lógico";
     const entradas=Object.entries(files).map(([r,v])=>[r,new TextEncoder().encode(v)]);
     await host.inicializar(entradas);window.old=await capture();
     return entradas.map(([r,b])=>[r,[...b]]);
   });
   const nuevos=files.map(([r,b])=>[r==="res/raw/a.txt"?"res/raw/c.txt":r,b]);
   const oldHash=huella(files),newHash=huella(nuevos);
   const old=await a.evaluate(h=>importar(window.old,h,"Copia anterior"),oldHash);
   assert.equal(old.id===pid,false);
   await b.evaluate(()=>host.cambiar(0,{tipo:"renombrar",origen:"res/raw/a.txt",destino:"res/raw/c.txt"}));
   const fresh=await b.evaluate(async h=>{window.fresh=await capture();return importar(fresh,h,"Copia renombrada");},newHash);
   assert.notEqual(old.id,fresh.id);assert.notEqual(fresh.id,pid);
   const sorted=a=>a.sort(([x],[y])=>x<y?-1:x>y?1:0);
   assert.deepEqual(sorted(old.files),sorted(files));assert.deepEqual(sorted(old.origen),sorted(files));
   assert.deepEqual(sorted(fresh.files),sorted(nuevos));assert.deepEqual(sorted(fresh.origen),sorted(nuevos));
   assert.equal(await a.evaluate(()=>old.sigueVigente()),false);
   assert.equal(await b.evaluate(()=>window.fresh.sigueVigente()),true);
   const resultat={touch,oldZip:old.bytesZip,newZip:fresh.bytesZip,oldFiles:old.files.length,newFiles:fresh.files.length,build:"not requested"};
   if(jar){
     await b.evaluate(async()=>{
       const sdk=await import("./catalogo-sdk.mjs"),descriptor=sdk.CATALOGO_SDK.porId("google-34");
       const raw=await (await fetch("./fixture-google34.jar")).arrayBuffer();
       if(await digest(raw)!==descriptor.sha256||raw.byteLength!==descriptor.bytes)throw Error("SDK no coincide");
       const path=sdk.CATALOGO_SDK.rutaCanonica(descriptor).slice(1).split("/");
       let dir=await navigator.storage.getDirectory();
       for(const d of path.slice(0,-1))dir=await dir.getDirectoryHandle(d,{create:true});
       const file=await dir.getFileHandle(path.at(-1),{create:true}),w=await file.createWritable();await w.write(raw);await w.close();
     });
     const built=await b.evaluate(async id=>{
       const build=await import("./build-copia-opfs.mjs");
       let artefacto;
       try{artefacto=await build.compilarCopiaDebug(id,"google-34");}
       catch(e){return {error:e.message,diagnostico:e.diagnostico};}
       const blob=await build.leerApkCompiladoDeCopia(id,artefacto);
       const bytes=new Uint8Array(await blob.arrayBuffer()),entries=await z.leerZip(bytes);
       const raw=entries.find(x=>x.ruta==="res/raw/c.txt");
       return {sha:await digest(bytes),artefacto:artefacto.sha256,vigente:await build.compararFuentesConApkDeCopia(id,artefacto),
         raw:raw?[...raw.datos]:null,names:entries.map(x=>x.ruta)};
     },fresh.id);
     assert.equal(built.error,undefined,JSON.stringify(built));
     assert.equal(built.sha,built.artefacto);assert.equal(built.vigente,true);
     assert.deepEqual(built.raw,files.find(([r])=>r==="res/raw/a.txt")[1]);
     assert(!built.names.includes("res/raw/a.txt"));
     resultat.build={sha:built.sha,resource:"res/raw/c.txt",verified:true};
   }
   assert.deepEqual(sorted(await a.evaluate(async id=>files((await e.exportarCopiaGuardada(id)).bytes),old.id)),sorted(files));
   assert.deepEqual(sorted(await b.evaluate(async id=>files((await e.exportarCopiaGuardada(id)).bytes),fresh.id)),sorted(nuevos));
   assert.equal(await a.evaluate(async h=>digest(z.zipDelArbol(await old.fuentesVerificadas(h))),oldHash),old.bytesZip);
   assert.equal(await b.evaluate(async h=>digest(z.zipDelArbol(await window.fresh.fuentesVerificadas(h))),newHash),fresh.bytesZip);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify(resultat));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
