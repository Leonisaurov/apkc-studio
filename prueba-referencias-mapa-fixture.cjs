const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const sha=b=>createHash("sha256").update(b).digest("hex");
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",manifest=Buffer.from('<manifest package="com.ejemplo.mapa"/>'),raw=Buffer.from("original");
const refs=[
 {ruta:"AndroidManifest.xml",fisica:"objetos/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",bytes:manifest.length,sha256:sha(manifest)},
 {ruta:"res/raw/a.txt",fisica:"objetos/cccccccc-cccc-4ccc-8ccc-cccccccccccc",bytes:raw.length,sha256:sha(raw)}
];
function expected(name){return sha(["f\tAndroidManifest.xml\t"+manifest.length+"\t"+sha(manifest),"d\tres\t0\t","d\tres/raw\t0\t","f\tres/raw/"+name+"\t"+raw.length+"\t"+sha(raw)].join("\n"));}
(async()=>{
 const allowed=new Set(["referencias-mapa-fixture.mjs","mapa-rutas-fixture.mjs","lectura-mapa-fixture.mjs","proyecto.js","app.js","almacen-proyectos.mjs","migracion-proyectos.mjs"]);
 const server=createServer(async(req,res)=>{
   const n=new URL(req.url,"http://localhost").pathname.slice(1);
   if(!n)return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>Referencias fixture</title>");
   if(!allowed.has(n))return res.writeHead(404).end();
   res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(resolve(__dirname,n)));
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port,externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
   async function pagina(){
     const page=await ctx.newPage();page.on("pageerror",e=>errores.push(e.message));await page.goto(url);
     await page.evaluate(async pid=>{
       window.r=await import("/referencias-mapa-fixture.mjs");window.s=await import("/lectura-mapa-fixture.mjs");
       const i=await import("/almacen-proyectos.mjs");window.z=await import("/proyecto.js");
       window.certificar=a=>a.proyecto===pid&&a.version===1&&a.espacio===r.ESPACIO_REFERENCIAS_FIXTURE;
       window.host=r.abrirReferenciasMapaFixture(pid,{version:1,certificarAlcance:certificar});
       window.identidad=i.crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture refs"});
       window.capturar=()=>s.capturarLecturaMapaFixture(host,identidad);
       window.objetos=async()=>{const raíz=await navigator.storage.getDirectory();return (await (await raíz.getDirectoryHandle(r.ESPACIO_REFERENCIAS_FIXTURE)).getDirectoryHandle(pid)).getDirectoryHandle("objetos");};
       window.foto=async()=>{
         const d=await objetos(),out=[];
         for await(const [name,h] of d.entries()){
           const f=await h.getFile();out.push([name,f.size,f.lastModified,[...new Uint8Array(await f.arrayBuffer())]]);
         }
         return out.sort(([a],[b])=>a<b?-1:a>b?1:0);
       };
       window.checkZip=async(snap,hash)=>[...z.zipDelArbol(await snap.fuentesVerificadas(hash))];
       window.tryRename=async(rev,dest)=>{try{await host.renombrar(rev,"res/raw/a.txt",dest);return "ok";}catch(e){return e.message;}};
     },pid);
     return page;
   }
   const a=await pagina(),b=await pagina();
   await a.evaluate(async({pid,refs,bytes})=>{
     const root=await navigator.storage.getDirectory();
     const d=await (await (await root.getDirectoryHandle(r.ESPACIO_REFERENCIAS_FIXTURE,{create:true})).getDirectoryHandle(pid,{create:true})).getDirectoryHandle("objetos",{create:true});
     for(let i=0;i<refs.length;i++){
       const h=await d.getFileHandle(refs[i].fisica.slice(8),{create:true}),w=await h.createWritable();
       await w.write(new Uint8Array(bytes[i]));await w.close();
     }
     await host.instalar(refs);
   },{pid,refs,bytes:[[...manifest],[...raw]]});
   const original=await a.evaluate(()=>foto());
   assert.equal(original.length,2);
   const denied=await a.evaluate(async pid=>{
     const res=[];for(const version of [undefined,0,2]){
       try{r.abrirReferenciasMapaFixture(pid,{version,certificarAlcance:certificar});res.push("unexpected");}catch(e){res.push(e.message);}
     }
     try{await r.abrirReferenciasMapaFixture(pid,{version:1}).leer();res.push("unexpected");}catch(e){res.push(e.message);}
     return res;
   },pid);
   assert(denied.slice(0,3).every(s=>s.includes("Versión")));assert.match(denied[3],/no certificado/);
   await a.evaluate(async()=>{window.old=await capturar();});
   const before=await a.evaluate(h=>checkZip(old,h),expected("a.txt"));
   // Close installer after durable confirmation; reader B sees revision 0.
   await a.close();
   assert.equal(await b.evaluate(async()=> (await host.leer()).revision),0);
   const c=await pagina();
   await c.evaluate(async()=>{window.old=await capturar();});
   const race=await Promise.all([b.evaluate(()=>tryRename(0,"res/raw/c.txt")),c.evaluate(()=>tryRename(0,"res/raw/d.txt"))]);
   assert.equal(race.filter(s=>s==="ok").length,1);
   const winner=race[0]==="ok"?"c.txt":"d.txt";
   assert.match(race.find(s=>s!=="ok"),/obsoleta/i);
   // Snapshot captured before rename still verifies and has same bytes.
   assert.deepEqual(await c.evaluate(h=>checkZip(old,h),expected("a.txt")),before);
   assert.equal(await c.evaluate(()=>old.sigueVigente()),false);
   await b.close();await c.close();
   const d=await pagina();
   const current=await d.evaluate(async h=>{
     window.fresh=await capturar();return {revision:fresh.revision,uuid:fresh.identidad.id,zip:await checkZip(fresh,h),rows:(await host.leer()).filas.map(({ruta,fisica})=>[ruta,fisica])};
   },expected(winner));
   assert.equal(current.revision,1);assert.equal(current.uuid,pid);
   assert.deepEqual(current.rows,[["AndroidManifest.xml",refs[0].fisica],["res/raw/"+winner,refs[1].fisica]]);
   assert.deepEqual(await d.evaluate(()=>foto()),original,"physical fixture paths/bytes changed");
   const record=await d.evaluate(async pid=>{
     const db=await new Promise((res,rej)=>{
       const q=indexedDB.open("apkc-mapa-referencias-fixture-v1",1);
       q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);
     });
     try{return await new Promise((res,rej)=>{
       const tx=db.transaction("mapas","readonly"),q=tx.objectStore("mapas").get(pid);
       tx.oncomplete=()=>res(q.result);tx.onabort=()=>rej(tx.error);
     });}finally{db.close();}
   },pid);
   assert.equal(record.version,1);assert.equal(record.revision,1);
   assert.deepEqual(record.filas,[refs[0],{...refs[1],ruta:"res/raw/"+winner}]);
   assert(record.filas.every(f=>!Object.hasOwn(f,"datos")));

   const files=await d.evaluate(async bytes=>(await z.leerZip(new Uint8Array(bytes))).map(f=>[f.ruta,[...(f.datos??[])]]),current.zip);
   assert.deepEqual(files.find(([name])=>name==="res/raw/"+winner)[1],[...raw]);
   assert(!files.some(([name])=>name==="res/raw/a.txt"));
   // A test-only writer modifies a preseeded fixture object; rejection must
   // not touch it, repair it, or expose a stale "current" snapshot.
   await d.evaluate(async key=>{
     const h=await (await objetos()).getFileHandle(key),w=await h.createWritable();await w.write("ORIGINAL");await w.close();
   },refs[1].fisica.slice(8));
   assert.equal(await d.evaluate(()=>fresh.sigueVigente()),false);
   await assert.rejects(d.evaluate(()=>host.leer()),/Contenido de referencia cambió/);
   assert.deepEqual((await d.evaluate(()=>foto())).find(([k])=>k===refs[1].fisica.slice(8))[3],[...Buffer.from("ORIGINAL")]);
   const rootNames=await d.evaluate(async()=>{const out=[];for await(const name of (await navigator.storage.getDirectory()).keys())out.push(name);return out;});
   assert.deepEqual(rootNames,["apkc-mapa-referencias-fixture"]);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({touch,revision:current.revision,uuid:current.uuid,winner,oldZip:sha(Buffer.from(before)),newZip:sha(Buffer.from(current.zip)),result:"PASS same fixture UUID, canonical ZIP, CAS, close/reopen, exact physical refs, mismatched reader denied, tamper rejected"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
