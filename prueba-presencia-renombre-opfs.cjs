// Browser fixture, no UI de renombrado. Usa el editor UUID real y un
// scope explícitamente cerrado en un contexto aislado de Chromium.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
const origen="res/raw/nota.txt",destino="res/raw/nueva.txt",texto="original 😃\r\n";
const op=i=>"abcdefde-abcd-4abc-8abc-"+String(i).padStart(12,"0");
(async()=>{
 const dist=await realpath(process.argv[2]),source=__dirname,prefix="/apkc-studio/";
 const overrides=new Set(["editor-copia.mjs","presencia-editor-renombre.mjs","presencia-journal-opfs.mjs"]);
 const exacto=!!process.env.APKC_PRESENCIA_EXACTA;
 if(exacto){for(const r of overrides)assert.deepEqual(await readFile(resolve(dist,r)),await readFile(resolve(source,r)),r+" paquete distinto");overrides.clear();}
 const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm",".png":"image/png",".webmanifest":"application/manifest+json"};
 const servidor=createServer(async(req,res)=>{
   const ruta=new URL(req.url,"http://localhost").pathname;
   const headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(ruta==="/harness")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><meta charset=utf-8><title>Fixture presencia</title>");
   if(!ruta.startsWith(prefix))return res.writeHead(404).end();
   const rel=ruta.slice(prefix.length)||"index.html",base=overrides.has(rel)?source:dist,f=resolve(base,rel);
   if(!f.startsWith(base+sep))return res.writeHead(404).end();
   try{
     let contenido=await readFile(f);
     if(!exacto&&rel==="sw.js") {
       // Virtual overlay only, preserve generated CSP and the package.
       const s=contenido.toString("utf8");
       contenido=Buffer.from(s.replace('"./editor-copia.mjs",','"./editor-copia.mjs", "./presencia-editor-renombre.mjs",'));
     }
     res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(contenido);
   }catch{res.writeHead(404).end();}
 });
 await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
 let browser;
 try {
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const movil=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(movil?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+servidor.address().port,errores=[],externas=[];
   ctx.on("page",p=>p.on("pageerror",e=>errores.push(e.message)));
   await ctx.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
   const inicio=await ctx.newPage();await inicio.goto(url+prefix);
   await inicio.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
   const control=await ctx.newPage();await control.goto(url+"/harness");
   const ids=await control.evaluate(async({origen,texto})=>{
     window.proyectoAPI=await import("/apkc-studio/proyecto-editable-opfs.mjs");
     window.journal=await import("/apkc-studio/journal-renombre-copia.mjs");
     window.presencia=await import("/apkc-studio/presencia-editor-renombre.mjs");
     window.host=await import("/apkc-studio/presencia-journal-opfs.mjs");
     window.opfsEditar=await import("/apkc-studio/editor-copia-opfs.mjs");
     window.docAPI=await import("/apkc-studio/documentos-editor.mjs");
     window.certificar=({proyecto,protocolo})=>proyecto===window.pid&&protocolo===presencia.PROTOCOLO_PRESENCIA_EDITOR;
     window.adaptador=()=>host.crearAdaptadorRenombreConPresencia(window.pid,{certificarAlcance:certificar});
     const crear=async nombre=>(await proyectoAPI.crearProyectoEditablePlantilla({nombre,paquete:"com.ejemplo.presencia",plantilla:"hola",api:34})).identidad.id;
     window.pid=await crear("Proyecto bajo prueba");window.vecino=await crear("Vecino fuera de la guarda");
     for(const id of [pid,vecino]){
       await navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
         const raiz=await navigator.storage.getDirectory(),p=await (await raiz.getDirectoryHandle("proyectos")).getDirectoryHandle(id);
         const partes=origen.split("/");let d=p;for(const x of partes.slice(0,-1))d=await d.getDirectoryHandle(x,{create:true});
         const h=await d.getFileHandle(partes.at(-1),{create:true}),w=await h.createWritable();
         await w.write(id===pid?texto:"vecino");await w.close();
       });
     }
     window.abrirBD=()=>new Promise((resolve,reject)=>{
       const r=indexedDB.open("apkc-studio-renombre-privado-v1",1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
     });
     window.filas=async tabla=>{
       const db=await abrirBD();try{return await new Promise((resolve,reject)=>{
         const t=db.transaction([tabla],"readonly"),q=t.objectStore(tabla).getAll();
         t.oncomplete=()=>resolve(q.result);t.onabort=()=>reject(t.error);
       });}finally{db.close();}
     };
     return [pid,vecino];
   },{origen,texto});
   const [pid,vecino]=ids,nombre="apkc-studio:presencia-editor-proyecto:"+pid,nombreVecino="apkc-studio:presencia-editor-proyecto:"+vecino;
   const candado="apkc-studio:/proyectos/"+pid,args=i=>({proyecto:pid,operacion:op(i),origen,destino});
   const snapshot=()=>control.evaluate(async ids=>{
     const opfs=await navigator.storage.getDirectory(),proyectos=await opfs.getDirectoryHandle("proyectos"),fotos={};
     for(const id of ids){
       const dir=await proyectos.getDirectoryHandle(id),entradas=[];
       async function recorrer(d,base){for await(const e of d.values()){
         const r=base+e.name;
         if(e.kind==="directory"){entradas.push([r+"/",null]);await recorrer(e,r+"/");}
         else entradas.push([r,[...new Uint8Array(await (await e.getFile()).arrayBuffer())]]);
       }}
       await recorrer(dir,"");fotos[id]=entradas.sort(([a],[b])=>a<b?-1:a>b?1:0);
     }return fotos;
   },ids);
   const inicial=await snapshot();
   await ctx.setOffline(true);
   const abrirEditor=async id=>{
     const p=await ctx.newPage();await p.goto(url+prefix+"editor-copia.html#"+id);
     await p.locator("#texto").waitFor({state:"visible"});return p;
   };
   const p1=await abrirEditor(pid),p2=await abrirEditor(pid),pVecino=await abrirEditor(vecino);
   const estadoLocks=()=>control.evaluate(()=>navigator.locks.query());
   const esperarTitulares=async(n,lock=nombre)=>control.waitForFunction(async({n,lock})=>
     (await navigator.locks.query()).held.filter(x=>x.name===lock&&x.mode==="shared").length===n,{n,lock});
   await esperarTitulares(2);await esperarTitulares(1,nombreVecino);
   await p1.locator("#archivos").selectOption(origen);
   await p1.waitForFunction(t=>document.querySelector("#texto").value===t,texto.replace(/\r\n/g,"\n"));
   await p1.locator("#texto").fill("borrador NO guardado");
   await p1.waitForFunction(()=>!document.querySelector("#guardar").disabled);
   const probarGuarda=i=>control.evaluate(async x=>{
     try{await journal.revisarRenombreArchivo(x,adaptador());return "inesperado";}
     catch(e){return e.message;}
   },args(i));
   assert.match(await probarGuarda(1),/editor cooperativo abierto/);
   assert.equal(await p1.locator("#texto").inputValue(),"borrador NO guardado");
   assert.deepEqual(await snapshot(),inicial);
   // Browser closes the page without firing beforeunload's confirmation:
   // the lock follows page lifetime. The clean second editor still blocks.
   await p1.close();await esperarTitulares(1);
   assert.match(await probarGuarda(2),/editor cooperativo abierto/);
   assert.deepEqual(await snapshot(),inicial);
   await p2.close();await esperarTitulares(0);
   // The other UUID still holds its shared presence, independently.
   assert((await estadoLocks()).held.some(x=>x.name===nombreVecino&&x.mode==="shared"));

   // A simulated old/non-cooperating client uses the real DocumentStore
   // without the presence lease. Absence of presence is NOT global proof.
   await control.evaluate(async({pid,origen})=>{
     const e=await opfsEditar.abrirArchivosEditables(pid);
     window.viejo=docAPI.crearDocumentosEditor({proyectoId:e.contexto.documento,fs:e.fs,revisiones:e.revisiones,bloqueos:e.bloqueos,
       programar:()=>Symbol("test"),cancelar:()=>{}});
     window.viejaRuta=e.ruta(origen);
     await viejo.abrirRuta(viejaRuta);viejo.cambiarTexto(viejaRuta,"cliente antiguo sucio");
   },{pid,origen});
   await esperarTitulares(0);
   assert.equal(await control.evaluate(()=>viejo.estado(viejaRuta).sucio),true);
   const desconocido=await control.evaluate(async x=>{
     const a=host.crearAdaptadorRenombreConPresencia(x.proyecto);
     const guarda=presencia.crearGuardaPresenciaRenombre(x.proyecto);
     if((await guarda.estadoDocumentos(x.proyecto,[x.origen,x.destino])).length)throw Error("Guardas conocidas sin exclusión");
     try{await journal.revisarRenombreArchivo(x,a);return "inesperado";}
     catch(e){return e.message;}
   },args(3));
   assert.match(desconocido,/No se puede certificar/);
   assert.equal(await control.evaluate(()=>viejo.estado(viejaRuta).texto),"cliente antiguo sucio");
   await control.evaluate(()=>viejo.cerrarTodo({vaciar:false}));
   assert.deepEqual(await snapshot(),inicial);

   // A page with a valid but unregistered UUID must not retain a presence
   // lock after failing before DocumentStore initialization.
   const invalido=op(99),sinProyecto=await ctx.newPage();
   await sinProyecto.goto(url+prefix+"editor-copia.html#"+invalido);
   await sinProyecto.waitForFunction(()=>/proyecto no|no se encontr|proyecto editable/i.test(document.querySelector("#estado").textContent));
   assert.equal(await sinProyecto.locator("#texto").isVisible(),false);
   await esperarTitulares(0,"apkc-studio:presencia-editor-proyecto:"+invalido);
   const libreHasta=Date.now()+5000;let libre=false;
   while(!libre&&Date.now()<libreHasta){
     libre=await control.evaluate(p=>navigator.locks.request(presencia.nombrePresenciaEditor(p),{mode:"exclusive",ifAvailable:true},lock=>!!lock),invalido);
     if(!libre)await new Promise(r=>setTimeout(r,30));
   }
   assert.ok(libre,"El editor que no pudo abrir documentos retuvo presencia");
   await sinProyecto.close();

   // Even an explicitly asserted certificate may be withdrawn during review.
   const revocado=await control.evaluate(async x=>{
     let n=0;const a=host.crearAdaptadorRenombreConPresencia(x.proyecto,{certificarAlcance:()=>++n<3});
     try{await journal.revisarRenombreArchivo(x,a);return "inesperado";}catch(e){return e.message;}
   },args(4));
   assert.match(revocado,/documentos abiertos\/desconocidos/);

   // Fixture now has known scope: all cooperating editors for pid closed,
   // old fixture's DocumentStore disconnected; hold presence exclusive while
   // staging has already committed, then attempt a new actual editor.
   await control.evaluate(x=>{
     const base=adaptador(),a={...base,crearStagingExclusivo:async(...par)=>{
       const ok=await base.crearStagingExclusivo(...par);if(ok!==true)throw Error("No se confirmó stage");
       window.pausa=true;await new Promise(r=>{window.reanudar=r;});return ok;
     }};
     window.tarea=(async()=>journal.prepararRespaldoRenombre(await journal.revisarRenombreArchivo(x,a),a))()
       .then(v=>{window.terminado=true;return v;},e=>{window.errorTarea=e.message;window.terminado=true;return null;});
   },args(5));
   await control.waitForFunction(()=>window.pausa===true||window.terminado===true);
   assert.equal(await control.evaluate(()=>window.pausa),true,await control.evaluate(()=>window.errorTarea));
   const p3=await ctx.newPage();await p3.goto(url+prefix+"editor-copia.html#"+pid);
   await control.waitForFunction(async({nombre,candado})=>{
     const {held,pending}=await navigator.locks.query();
     return held.some(x=>x.name===nombre&&x.mode==="exclusive")&&
       held.some(x=>x.name===candado&&x.mode==="exclusive")&&
       pending.some(x=>x.name===nombre&&x.mode==="shared");
   },{nombre,candado});
   assert.equal(await p3.locator("#texto").isVisible(),false,"Editor abrió DocumentStore antes de la presencia");
   await control.evaluate(()=>window.reanudar());
   assert.equal((await control.evaluate(()=>window.tarea)).estado,"solo-respaldo-verificado");
   await p3.locator("#texto").waitFor({state:"visible"});await esperarTitulares(1);
   await p3.locator("#archivos").selectOption(origen);
   await p3.waitForFunction(t=>document.querySelector("#texto").value===t,texto.replace(/\r\n/g,"\n"));
   const bloqueada=await control.evaluate(async({pid,o})=>{
     try{await journal.cancelarRespaldoRenombre(pid,o,adaptador());return "inesperado";}
     catch(e){return e.message;}
   },{pid,o:op(5)});
   assert.match(bloqueada,/editor cooperativo abierto/);
   assert.equal((await control.evaluate(()=>filas("respaldos"))).length,1);
   await p3.close();await esperarTitulares(0);
   // A page-close acknowledgment and query snapshot can precede lock
   // release. Use the actual exclusive acquisition to decide, not query;
   // retry only an explicit "editor abierto" rejection for a bounded time.
   let cancelado;
   const limite=Date.now()+5000;
   while(!cancelado){
     try{cancelado=await control.evaluate(({pid,o})=>journal.cancelarRespaldoRenombre(pid,o,adaptador()),{pid,o:op(5)});}
     catch(e){
       if(!/editor cooperativo abierto/.test(e.message)||Date.now()>=limite)throw e;
       await new Promise(r=>setTimeout(r,50));
     }
   }
   assert.equal(cancelado.estado,"cancelado");
   assert.deepEqual(await snapshot(),inicial);assert.equal((await control.evaluate(()=>filas("respaldos"))).length,0);
   assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
   console.log("Presence UUID: two real editors (dirty + clean), abrupt close, other UUID independent, non-cooperator dirty/default deny, scope revoked, new editor waits until prepared, cancel deferred; no project writes; package="+(exacto?"exact":"overlay")+"; touch="+movil);
 }finally{await browser?.close();await new Promise(r=>servidor.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
