const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const sha=b=>createHash("sha256").update(b).digest("hex");
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",manifest=Buffer.from('<manifest package="com.ejemplo.mapa"/>'),
 original="\uFEFFhola\r\nmundo\r\n",aText="\uFEFFUNO\r\nmundo\r\n",bText="\uFEFFDOS\r\nmundo\r\n",fin="\uFEFFfinal\r\nmundo\r\n";
function hash(datos){const b=Buffer.from(datos);return sha(["f\tAndroidManifest.xml\t"+manifest.length+"\t"+sha(manifest),"d\tres\t0\t","d\tres/raw\t0\t","f\tres/raw/c.txt\t"+b.length+"\t"+sha(b)].join("\n"));}
(async()=>{
 const server=createServer(async(req,res)=>{
   const n=new URL(req.url,"http://localhost").pathname.slice(1);
   if(!n)return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>DocumentStore snapshot fixture</title>");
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
       const w=await import("/escritor-snapshot-fixture.mjs"),i=await import("/almacen-proyectos.mjs"),ds=await import("/documentos-snapshot-fixture.mjs");
       const s=await import("/lectura-mapa-fixture.mjs"),f=await import("/fuente-snapshot-build.mjs"),ed=await import("/lectura-editor-snapshot.mjs");
       window.identidad=i.crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture DS"});
       window.host=w.abrirEscritorSnapshotFixture(pid,{version:2,certificarAlcance:a=>a.proyecto===pid&&a.version===2&&a.espacio==="apkc-escritor-snapshot-fixture-v2"});
       window.ruta=identidad.root+"/res/raw/c.txt";
       const remoto={...host,async confirmar(op){
         const r=await host.confirmar(op);
         if(window.pausaCommit){window.confirmado=op;await new Promise(resolve=>window.reanudar=resolve);}
         return r;
       }};
       window.avisos=[];window.errorEditor=[];
       // No timer-driven writes: test controls explicit save, read and observe.
       let id=0;window.doc=ds.abrirDocumentosSnapshotFixture({version:2,identidad,host:remoto,programar:()=>++id,cancelar:()=>{},
         alCambiar:(foto,e)=>avisos.push({motivo:e.motivo,conflictos:foto.conflictos}),
         alError:e=>errorEditor.push(e.message)});
       window.capture=async huella=>{
         const snap=await s.capturarLecturaMapaFixture(host,identidad);
         const fuente=await f.abrirFuenteSnapshotBuild({version:1,captura:snap,huella,proyecto:pid});
         const lector=ed.abrirLecturaEditorSnapshot({version:1,fuente,proyecto:pid});
         return {revision:fuente.revision,build:await fuente.procesar(),texto:(await lector.leerTexto(ruta)).texto,vigente:await fuente.sigueVigente()};
       };
     },pid);
     return p;
   }
   const a=await pagina(),b=await pagina();
   const init=await a.evaluate(async files=>host.instalar(files.map(([r,b])=>[r,new Uint8Array(b)])),[["AndroidManifest.xml",[...manifest]],["res/raw/a.txt",[...Buffer.from(original)]]]);
   await a.evaluate(()=>host.renombrar(0,"res/raw/a.txt","res/raw/c.txt"));
   const initialRef=(await a.evaluate(()=>host.catalogo())).filas.find(f=>f.ruta==="res/raw/c.txt");
   assert.equal(initialRef.documento,init.filas.find(f=>f.ruta==="res/raw/a.txt").documento);
   const initialA=await a.evaluate(()=>doc.abrirRuta(ruta)),initialB=await b.evaluate(()=>doc.abrirRuta(ruta));
   assert.equal(initialA.texto,original);assert.equal(initialB.revision,initialA.revision);
   assert(initialA.revision.startsWith(initialRef.blob+"#"));
   await b.evaluate(texto=>doc.cambiarTexto(ruta,texto),bText);
   await a.evaluate(texto=>doc.cambiarTexto(ruta,texto),aText);
   const saved=await a.evaluate(()=>doc.guardar(ruta));
   assert.equal(saved.ok,true,JSON.stringify(saved));
   await b.waitForFunction(()=>doc.foto().conflictos.includes(ruta));
   const conflict=await b.evaluate(()=>doc.conflicto(ruta));
   assert.equal(conflict.local,bText);assert.equal(conflict.remoto.texto,aText);
   const bState=await b.evaluate(()=>doc.estado(ruta));
   assert.equal(bState.texto,bText);assert.equal(bState.sucio,true);
   assert.equal((await b.evaluate(()=>doc.guardar(ruta))).ok,false);
   const post=await a.evaluate(()=>host.catalogo()),ref=post.filas.find(f=>f.ruta==="res/raw/c.txt");
   assert.equal(post.revision,2);assert.equal(ref.documento,initialRef.documento);assert.notEqual(ref.blob,initialRef.blob);
   const state=await a.evaluate(()=>doc.estado(ruta));assert.equal(state.sucio,false);assert(state.revision.startsWith(ref.blob+"#"));
   assert.equal((await a.evaluate(()=>doc.leerDocumento(ruta))).revision,state.revision);
   const after=await b.evaluate(h=>capture(h),hash(aText));assert.equal(after.revision,2);assert.equal(after.texto,aText);
   // A commit can complete before the DocumentStore observes its answer.
   // Close A while waiting immediately after the durable CAS.
   await a.evaluate(texto=>{window.pausaCommit=true;doc.cambiarTexto(ruta,texto);window.save=doc.guardar(ruta);},fin);
   await a.waitForFunction(()=>!!window.confirmado);
   const op=await a.evaluate(()=>window.confirmado);
   await a.close();
   // B's local draft remains, no automatic acceptance. Fresh read is latest
   // even without the post-save BroadcastChannel event from A.
   const retained=await b.evaluate(()=>doc.estado(ruta));assert.equal(retained.texto,bText);assert.equal(retained.sucio,true);
   const observed=await b.evaluate(()=>doc.conflicto(ruta));assert.equal(observed.local,bText);assert.equal(observed.remoto.texto,fin);
   assert.equal((await b.evaluate(op=>host.recuperar(op),op)).estado,"confirmado");
   const c=await pagina(),reopened=await c.evaluate(()=>doc.abrirRuta(ruta));
   assert.equal(reopened.texto,fin);assert.equal(reopened.sucio,false);
   const cat=await c.evaluate(()=>host.catalogo()),finalRef=cat.filas.find(f=>f.ruta==="res/raw/c.txt");
   assert.equal(cat.revision,3);assert.equal(finalRef.documento,initialRef.documento);assert(reopened.revision.startsWith(finalRef.blob+"#"));
   assert.equal((await c.evaluate(()=>doc.leerDocumento(ruta))).revision,reopened.revision);
   const current=await c.evaluate(h=>capture(h),hash(fin));
   assert.equal(current.revision,3);assert.equal(current.texto,fin);assert.notEqual(current.build,after.build);
   assert.equal(current.vigente,true);
   assert.deepEqual(await b.evaluate(()=>errorEditor),[]);
   assert.deepEqual(await c.evaluate(()=>errorEditor),[]);
   assert.deepEqual(await c.evaluate(async()=>{const x=[];for await(const n of (await navigator.storage.getDirectory()).keys())x.push(n);return x;}),[]);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({touch,uuid:pid,revision:cat.revision,previousBuild:after.build,currentBuild:current.build,result:"PASS real DocumentStore open/edit/save/read/observe, retained conflict draft, durable CAS close/reopen, same BuildService revision"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
