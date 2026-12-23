const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const sha=b=>createHash("sha256").update(b).digest("hex");
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",manifest=Buffer.from('<manifest package="com.ejemplo.mapa"/>'),
 old=Buffer.from("\uFEFFhola\r\nmundo\r\n"),edit=Buffer.from("\uFEFFadiós\r\nmundo\r\n"),other=Buffer.from("\uFEFFotro\r\nmundo\r\n");
function hash(name,datos){return sha(["f\tAndroidManifest.xml\t"+manifest.length+"\t"+sha(manifest),"d\tres\t0\t","d\tres/raw\t0\t","f\tres/raw/"+name+"\t"+datos.length+"\t"+sha(datos)].join("\n"));}
(async()=>{
 const server=createServer(async(req,res)=>{
   const n=new URL(req.url,"http://localhost").pathname.slice(1);
   if(!n)return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>Escritor snapshot fixture</title>");
   if(!/^[a-zA-Z0-9_/-]+\.(?:mjs|js)$/.test(n))return res.writeHead(404).end();
   const f=resolve(__dirname,n);if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
   try{const b=await readFile(f);res.writeHead(200,{"Content-Type":"text/javascript"}).end(b);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port,externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
   async function pagina(){
     const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url);
     await p.evaluate(async pid=>{
       window.w=await import("/escritor-snapshot-fixture.mjs");window.s=await import("/lectura-mapa-fixture.mjs");
       window.f=await import("/fuente-snapshot-build.mjs");window.ed=await import("/lectura-editor-snapshot.mjs");
       const i=await import("/almacen-proyectos.mjs");window.identidad=i.crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture escritor"});
       window.cert=a=>a.proyecto===pid&&a.version===2&&a.espacio==="apkc-escritor-snapshot-fixture-v2";
       window.host=w.abrirEscritorSnapshotFixture(pid,{version:2,certificarAlcance:cert});
       window.capture=async hash=>{
         const snap=await s.capturarLecturaMapaFixture(host,identidad);
         const fuente=await f.abrirFuenteSnapshotBuild({version:1,captura:snap,huella:hash,proyecto:pid});
         const lector=ed.abrirLecturaEditorSnapshot({version:1,fuente,proyecto:pid});
         return {snap,fuente,lector};
       };
       window.view=async c=>{
         const rutas=await c.lector.listar(),out={};for(const p of rutas)out[p]=(await c.lector.leerTexto(c.lector.ruta(p))).texto;
         return {revision:c.lector.revision,out,build:await c.fuente.procesar(),vigente:await c.lector.sigueVigente()};
       };
       window.preparar=async ({ref,revision,antes,datos})=>host.prepararEdicion({revision,documento:ref.documento,ruta:ref.ruta,blob:ref.blob,antes:new Uint8Array(antes),datos:new Uint8Array(datos)});
       window.confirmar=async op=>{try{return await host.confirmar(op);}catch(e){return {error:e.message};}};
       window.filas=async tabla=>{
         const db=await new Promise((res,rej)=>{const q=indexedDB.open("apkc-escritor-snapshot-fixture-v2",1);q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);});
         try{return await new Promise((res,rej)=>{const tx=db.transaction(tabla,"readonly"),q=tx.objectStore(tabla).getAll();tx.oncomplete=()=>res(q.result);tx.onabort=()=>rej(tx.error);});}finally{db.close();}
       };
     },pid);
     return p;
   }
   const a=await pagina(),b=await pagina();
   const initial=await a.evaluate(async files=>host.instalar(files.map(([r,v])=>[r,new Uint8Array(v)])),[["AndroidManifest.xml",[...manifest]],["res/raw/a.txt",[...old]]]);
   const original=initial.filas.find(f=>f.ruta==="res/raw/a.txt");
   assert.equal(initial.revision,0);
   const cuotaInicial=await a.evaluate(()=>host.consultarCuota());
   assert.equal(cuotaInicial.revision,0);assert.deepEqual(cuotaInicial.proyecto.activos,{objetos:2,bytes:manifest.length+old.length});
   assert.deepEqual(cuotaInicial.proyecto.journal,{objetos:0,bytes:0});assert.equal(cuotaInicial.permiteEliminar,false);
   await a.evaluate(async h=>{window.first=await capture(h);},hash("a.txt",old));
   await b.evaluate(()=>host.renombrar(0,"res/raw/a.txt","res/raw/c.txt"));
   assert.equal(await a.evaluate(()=>first.lector.sigueVigente()),false);
   const ref=(await b.evaluate(()=>host.catalogo())).filas.find(f=>f.ruta==="res/raw/c.txt");
   assert.equal(ref.documento,original.documento);assert.equal(ref.blob,original.blob);
   await b.evaluate(async h=>{window.old=await capture(h);},hash("c.txt",old));
   const previous=await b.evaluate(()=>view(window.old)),args={ref,revision:1,antes:[...old],datos:[...edit]};
   const denied=await a.evaluate(async pid=>{
     try{w.abrirEscritorSnapshotFixture(pid,{version:1,certificarAlcance:cert});return false;}catch{}
     try{await w.abrirEscritorSnapshotFixture(pid,{version:2}).leer();return false;}catch{return true;}
   },pid);assert.equal(denied,true);
   await assert.rejects(a.evaluate(x=>preparar({...x,antes:x.antes.map((b,i)=>i?b:0)}),args),/Conflicto/);
   // Before commit: writer prepares immutable object + journal durable, then
   // closes without calling confirm. Another window discovers operation.
   const op=await a.evaluate(x=>preparar(x),args);
   await a.close();
   const pending=await b.evaluate(()=>host.listarOperaciones());
   assert.deepEqual(pending,[{operacion:op,estado:"preparado",revision:1,documento:ref.documento}]);
   assert.deepEqual(await b.evaluate(op=>host.recuperar(op),op),{estado:"preparado",revision:1,aplicable:true});
   assert.equal((await b.evaluate(()=>view(window.old))).vigente,true);
   const c=await pagina();
   const rival=await c.evaluate(x=>preparar(x),{...args,datos:[...other]});
   const race=await Promise.all([b.evaluate(x=>confirmar(x),op),c.evaluate(x=>confirmar(x),rival)]);
   assert.equal(race.filter(x=>x.estado==="confirmado").length,1);
   assert.match(race.find(x=>x.error).error,/cambió|obsoleto|CAS/i);
   const winner=race[0].estado==="confirmado"?op:rival,loser=winner===op?rival:op,winnerData=winner===op?edit:other;
   assert.equal((await b.evaluate(()=>view(window.old))).out["res/raw/c.txt"],old.toString());
   assert.equal(await b.evaluate(()=>window.old.lector.sigueVigente()),false);
   // After commit: close both participants; reopen and inspect durable
   // record, references and same UUID. Idempotent confirm cannot increment.
   await b.close();await c.close();const d=await pagina();
   assert.deepEqual(await d.evaluate(op=>host.recuperar(op),winner),{estado:"confirmado",revision:2,aplicable:false});
   assert.deepEqual(await d.evaluate(op=>host.recuperar(op),loser),{estado:"preparado",revision:2,aplicable:false});
   assert.equal((await d.evaluate(op=>confirmar(op),winner)).estado,"confirmado");
   assert.match((await d.evaluate(op=>confirmar(op),loser)).error,/cambió/);
   const current=await d.evaluate(()=>host.catalogo()),newRef=current.filas.find(f=>f.ruta==="res/raw/c.txt");
   assert.equal(current.revision,2);assert.equal(current.proyecto,pid);assert.equal(newRef.documento,ref.documento);assert.notEqual(newRef.blob,ref.blob);
   const updated=await d.evaluate(async h=>view(await capture(h)),hash("c.txt",winnerData));
   assert.equal(updated.out["res/raw/c.txt"],winnerData.toString());assert.notEqual(updated.build,previous.build);
   const objects=await d.evaluate(()=>filas("objetos"));
   assert.equal(objects.length,4);
   const obj=objects.find(o=>o.id===ref.blob);assert.deepEqual(Object.values(obj.datos),[...old]);
   assert.equal(objects.find(o=>o.id===newRef.blob).documento,ref.documento);
   assert.deepEqual(Object.values(objects.find(o=>o.id===newRef.blob).datos),[...winnerData]);
   assert.deepEqual((await d.evaluate(()=>filas("journal"))).map(x=>x.estado).sort(),["confirmado","preparado"]);
   const cuota=await d.evaluate(()=>host.consultarCuota());
   assert.equal(cuota.revision,2);assert.deepEqual(cuota.proyecto.activos,{objetos:2,bytes:manifest.length+winnerData.length});
   assert.deepEqual(cuota.proyecto.journal,{objetos:2,bytes:old.length+(winner===op?other:edit).length});
   assert.deepEqual(cuota.proyecto.sinReferenciaActual,{objetos:0,bytes:0});
   assert.equal(cuota.proyecto.total.objetos,4);assert.equal(cuota.proyecto.journals,2);assert.equal(cuota.permiteEliminar,false);
   const segundo=await d.evaluate(async bytes=>{
     const id=crypto.randomUUID(),otro=w.abrirEscritorSnapshotFixture(id,{version:2,certificarAlcance:a=>a.proyecto===id});
     await otro.instalar([["AndroidManifest.xml",new Uint8Array(bytes)],["res/raw/ajeno.txt",new Uint8Array([9,8,7])]]);
     const antes=await Promise.all([filas("catalogos"),filas("objetos"),filas("journal")]);
     const propia=await host.consultarCuota(),ajena=await otro.consultarCuota();
     const despues=await Promise.all([filas("catalogos"),filas("objetos"),filas("journal")]);
     return {propia,ajena,antes,despues};
   },[...manifest]);
   assert.deepEqual(segundo.antes,segundo.despues);assert.deepEqual(segundo.propia.proyecto,cuota.proyecto);
   assert.equal(segundo.propia.global.objetos,6);assert.equal(segundo.propia.global.bytes,cuota.global.bytes+manifest.length+3);
   assert.deepEqual(segundo.ajena.proyecto.activos,{objetos:2,bytes:manifest.length+3});assert.equal(segundo.ajena.permiteEliminar,false);
   // Corrupt only the synthetic fixture after all normal checks; audit
   // must never treat bytes with a bad digest as an admissible inventory.
   await d.evaluate(async ref=>{
     const db=await new Promise((res,rej)=>{const q=indexedDB.open("apkc-escritor-snapshot-fixture-v2",1);q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);});
     try{await new Promise((res,rej)=>{const t=db.transaction("objetos","readwrite"),o=t.objectStore("objetos"),q=o.get([ref.proyecto,ref.blob]);
       q.onsuccess=()=>{const x=q.result;x.datos[0]^=1;o.put(x);};t.oncomplete=()=>res();t.onabort=()=>rej(t.error);});}finally{db.close();}
   },{proyecto:pid,blob:newRef.blob});
   await assert.rejects(d.evaluate(()=>host.consultarCuota()),/Objeto de inventario no verificable/);
   console.log(JSON.stringify({touch,result:"PASS readonly fixture quota: catalog/journal counts, global cap, UUID isolation and no mutations"}));
   assert.deepEqual(await d.evaluate(async()=>{const out=[];for await(const n of (await navigator.storage.getDirectory()).keys())out.push(n);return out;}),[]);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({touch,uuid:pid,oldRevision:previous.build,newRevision:updated.build,revision:current.revision,objects:objects.length,result:"PASS stable doc ID, real new immutable bytes, CAS, discover before commit, recover after close, no OPFS"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
