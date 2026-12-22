// Harness explícito, no pantalla de Studio. Carga solo los dos módulos de
// journal desde este checkout; las dependencias restantes del paquete real.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {realpath,readFile}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
const fuente="res/raw/origen.dat",destino="res/raw/destino.dat",bytes=[0,255,1,13,10,239,187,191];
const op=i=>"abcdefde-abcd-4abc-8abc-"+String(i).padStart(12,"0");
(async()=>{
 const dist=await realpath(process.argv[2]),source=__dirname,prefix="/apkc-studio/";
 const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const overlays=new Set(["journal-renombre-opfs.mjs","journal-renombre-copia.mjs"]);
 if(process.env.APKC_JOURNAL_EXACTO){
   for(const rel of overlays)assert.deepEqual(await readFile(resolve(dist,rel)),await readFile(resolve(source,rel)),rel+" paquete distinto");
   overlays.clear();
 }
 const servidor=createServer(async(req,res)=>{
   const ruta=new URL(req.url,"http://localhost").pathname;
   const headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(ruta==="/harness")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><meta charset=utf-8><title>Fixture journal</title>");
   if(!ruta.startsWith(prefix))return res.writeHead(404).end();
   const rel=ruta.slice(prefix.length),f=resolve(overlays.has(rel)?source:dist,rel);
   const base=overlays.has(rel)?source:dist;
   if(!f.startsWith(base+sep))return res.writeHead(404).end();
   try{const contenido=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(contenido);}
   catch{res.writeHead(404).end();}
 });
 await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
 let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const movil=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(movil?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
   const url="http://127.0.0.1:"+servidor.address().port,externas=[],errores=[];
   ctx.on("page",p=>p.on("pageerror",e=>errores.push(e.message)));
   await ctx.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
   async function abrir(){
     const p=await ctx.newPage();await p.goto(url+"/harness");
     await p.evaluate(async()=>{
       window.journal=await import("/apkc-studio/journal-renombre-copia.mjs");
       window.host=await import("/apkc-studio/journal-renombre-opfs.mjs");
       window.proyectoAPI=await import("/apkc-studio/proyecto-editable-opfs.mjs");
       window.guardas=(p,rutas)=>rutas.map(ruta=>({ruta,conocido:true,abierto:false,sucio:false,conflicto:false,guardando:false}));
       window.adapter=p=>host.crearAdaptadorRespaldoRenombre(p,{estadoDocumentos:guardas});
       window.abrirBD=()=>new Promise((resolve,reject)=>{
         const r=indexedDB.open(host.DB_JOURNAL_RENOMBRE,1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
       });
       window.filas=async tabla=>{
         const db=await abrirBD();try{return await new Promise((resolve,reject)=>{
           const t=db.transaction([tabla],"readonly"),q=t.objectStore(tabla).getAll();
           t.oncomplete=()=>resolve(q.result);t.onabort=()=>reject(t.error);
         });}finally{db.close();}
       };
       window.iniciarPausa=({p,o,origen,destino,fase,accion})=>{
         const base=adapter(p),a={...base};
         const original=base[fase];
         a[fase]=async(...args)=>{
           const v=await original(...args);
           if(v!==true)throw Error("La fase de pausa no confirmó transacción");
           window.pausa=fase;await new Promise(()=>{});
         };
         window.terminado=false;
         window.tarea=(async()=>{
           if(accion==="preparar"){
             const plan=await journal.revisarRenombreArchivo({proyecto:p,operacion:o,origen,destino},a);
             return journal.prepararRespaldoRenombre(plan,a);
           }
           if(accion==="continuar")return journal.continuarRespaldoRenombre(p,o,a);
           return journal.cancelarRespaldoRenombre(p,o,a);
         })().then(v=>{window.terminado=true;return v;},e=>{window.terminado=true;window.errorTarea=e.message;return null;});
       };
     });
     return p;
   }
   const control=await abrir(),a=await abrir(),b=await abrir(),c=await abrir(),d=await abrir();
   const ids=await control.evaluate(async({fuente,bytes})=>{
     const p=(await proyectoAPI.crearProyectoEditablePlantilla({nombre:"Journal fixture",paquete:"com.ejemplo.journal",plantilla:"hola",api:34})).identidad.id;
     const q=(await proyectoAPI.crearProyectoEditablePlantilla({nombre:"Journal vecino",paquete:"com.ejemplo.vecino",plantilla:"hola",api:34})).identidad.id;
     for(const [id,contenido] of [[p,bytes],[q,[...bytes,9]]]){
       await navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
         const opfs=await navigator.storage.getDirectory();
         let dir=await (await opfs.getDirectoryHandle("proyectos")).getDirectoryHandle(id);
         const partes=fuente.split("/");for(const x of partes.slice(0,-1))dir=await dir.getDirectoryHandle(x,{create:true});
         const f=await dir.getFileHandle(partes.at(-1),{create:true}),w=await f.createWritable();
         await w.write(Uint8Array.from(contenido));await w.close();
       });
     }
     return [p,q];
   },{fuente,bytes});
   const [pid,vecino]=ids,candado="apkc-studio:/proyectos/"+pid;
   const args=(i,fin=destino)=>({proyecto:pid,operacion:op(i),origen:fuente,destino:fin});
   const snapshot=()=>control.evaluate(async ids=>{
     const opfs=await navigator.storage.getDirectory(),proyectos=await opfs.getDirectoryHandle("proyectos"),fotos={};
     for(const id of ids){
       const raiz=await proyectos.getDirectoryHandle(id),entradas=[];
       async function recorrer(d,base){for await(const e of d.values()){
         const ruta=base+e.name;
         if(e.kind==="directory"){entradas.push([ruta+"/",null]);await recorrer(e,ruta+"/");}
         else{const f=await e.getFile();entradas.push([ruta,[...new Uint8Array(await f.arrayBuffer())]]);}
       }}
       await recorrer(raiz,"");fotos[id]=entradas.sort(([a],[b])=>a<b?-1:a>b?1:0);
     }
     return fotos;
   },ids);
   const original=await snapshot();
   // All code loaded before disconnect. Subsequent operations are browser
   // storage, not a server/backend operation.
   await ctx.setOffline(true);
   const inspeccionar=(i,p=control)=>p.evaluate(({pid,o})=>journal.inspeccionarJournalRenombre(pid,o,adapter(pid)),{pid,o:op(i)});
   const continuar=(i,p=control)=>p.evaluate(({pid,o})=>journal.continuarRespaldoRenombre(pid,o,adapter(pid)),{pid,o:op(i)});
   const cancelar=i=>control.evaluate(({pid,o})=>journal.cancelarRespaldoRenombre(pid,o,adapter(pid)),{pid,o:op(i)});
   const preparar=(i,fin=destino)=>control.evaluate(async x=>{const a=adapter(x.proyecto);return journal.prepararRespaldoRenombre(await journal.revisarRenombreArchivo(x,a),a);},args(i,fin));
   // Without a real cross-window guard provider, the host defaults to unknown.
   assert.match(await control.evaluate(async x=>{
     try{await journal.revisarRenombreArchivo(x,host.crearAdaptadorRespaldoRenombre(x.proyecto));return "inesperado";}
     catch(e){return e.message;}
   },args(1)),/documentos abiertos\/desconocidos/);
   assert.equal((await inspeccionar(1)).estado,"sin-journal");
   // Disable strict durability on this private DB via test double only.
   const falloDurabilidad=await control.evaluate(async x=>{
     const a=adapter(x.proyecto),plan=await journal.revisarRenombreArchivo(x,a);
     const original=IDBDatabase.prototype.transaction;
     IDBDatabase.prototype.transaction=function(tablas,modo,opciones){
       return this.name===host.DB_JOURNAL_RENOMBRE&&modo==="readwrite"
         ? original.call(this,tablas,modo,{durability:"relaxed"}):original.call(this,tablas,modo,opciones);
     };
     try{await journal.prepararRespaldoRenombre(plan,a);return "inesperado";}
     catch(e){return e.message;}
     finally{IDBDatabase.prototype.transaction=original;}
   },args(2));
   assert.match(falloDurabilidad,/durabilidad estricta/);
   assert.equal((await inspeccionar(2)).estado,"sin-journal");
   const durabilidad=await control.evaluate(async()=>{
     const db=await abrirBD();try{
       const t=db.transaction(["journals"],"readwrite",{durability:"strict"}),modo=t.durability;
       await new Promise((res,rej)=>{t.oncomplete=res;t.onabort=()=>rej(t.error);});return modo;
     }finally{db.close();}
   });
   assert.equal(durabilidad,"strict");
   const datos={p:pid,o:op(3),origen:fuente,destino};
   async function pausa(page,fase,accion){
     await page.evaluate(x=>{iniciarPausa(x);},{...datos,fase,accion});
   }
   async function esperarPausa(page,fase){
     await page.waitForFunction(f=>window.pausa===f||window.terminado===true,fase);
     assert.equal(await page.evaluate(()=>window.pausa),fase,await page.evaluate(()=>window.errorTarea));
   }
   async function esperaLock(){
     await control.waitForFunction(async nombre=>{
       const {held,pending}=await navigator.locks.query();
       return held.some(x=>x.name===nombre&&x.mode==="exclusive")&&pending.some(x=>x.name===nombre&&x.mode==="exclusive");
     },candado);
   }

   // Close a document after the real IndexedDB journal commits, while a
   // second window is queued on the exact UUID lock.
   await pausa(a,"crearRegistroExclusivo","preparar");
   await esperarPausa(a,"crearRegistroExclusivo");
   assert.equal((await control.evaluate(()=>filas("journals"))).find(r=>r.operacion===op(3)).estado,"preparado");
   await pausa(b,"crearStagingExclusivo","continuar");await esperaLock();await a.close();
   await esperarPausa(b,"crearStagingExclusivo");
   const respaldo=await control.evaluate(async o=>{
     const s=(await filas("respaldos")).find(r=>r.operacion===o);
     return {datos:[...s.datos],marca:JSON.parse(s.marca),sha:s.sha256};
   },op(3));
   assert.deepEqual(respaldo.datos,bytes);assert.equal(respaldo.marca.proyecto,pid);
   assert.equal((await control.evaluate(()=>filas("journals"))).find(r=>r.operacion===op(3)).estado,"preparado");
   // Close again after stage add, before the journal's CAS.
   await c.evaluate(({pid,o})=>{window.cambio=journal.continuarRespaldoRenombre(pid,o,adapter(pid));},{pid,o:op(3)});
   await esperaLock();await b.close();
   assert.equal((await c.evaluate(()=>window.cambio)).estado,"solo-respaldo-verificado");
   assert.equal((await inspeccionar(3)).estado,"solo-respaldo-verificado");
   assert.deepEqual(await snapshot(),original);

   // Closing after private-stage removal leaves a durable canceling state.
   await pausa(c,"retirarStagingPropio","cancelar");await esperarPausa(c,"retirarStagingPropio");
   assert.equal((await control.evaluate(()=>filas("journals"))).find(r=>r.operacion===op(3)).estado,"cancelando");
   assert.equal((await control.evaluate(()=>filas("respaldos"))).some(r=>r.operacion===op(3)),false);
   await d.evaluate(({pid,o})=>{window.cambio=journal.cancelarRespaldoRenombre(pid,o,adapter(pid));},{pid,o:op(3)});
   await esperaLock();await c.close();
   assert.equal((await d.evaluate(()=>window.cambio)).estado,"cancelado");
   assert.equal((await inspeccionar(3)).estado,"cancelado");
   assert.deepEqual(await snapshot(),original);

   // Real IDB CAS must not accept the old prepared state a second time, or
   // an unowned/forged stage. Project root remains read-only.
   assert.equal((await preparar(4)).estado,"solo-respaldo-verificado");
   assert.equal(await control.evaluate(async ({pid,o})=>{
     const a=adapter(pid);return a.conCandadoProyecto(pid,async()=>{
       const r=await a.leerRegistro(pid,o);
       const falso={...r,estado:"preparado"};
       return a.actualizarRegistroCAS(pid,o,falso,r);
     });
   },{pid,o:op(4)}),false);
   assert.equal(await control.evaluate(async ({pid,vecino,o})=>{
     const a=adapter(pid);try{await a.conCandadoProyecto(vecino,()=>a.leerRegistro(vecino,o));return false;}catch{return true;}
   },{pid,vecino,o:op(4)}),true);
   assert.equal((await cancelar(4)).estado,"cancelado");

   // Simulate a stale same-size source via another legitimate writer lock;
   // no journal or stage may be created from the obsolete review.
   const stale=args(5);
   await d.evaluate(async x=>{window.staleA=adapter(x.proyecto);window.plan=await journal.revisarRenombreArchivo(x,staleA);},stale);
   const escribirPrueba=async(ruta,contenido)=>control.evaluate(async({pid,ruta,contenido})=>{
     await navigator.locks.request("apkc-studio:/proyectos/"+pid,async()=>{
       const opfs=await navigator.storage.getDirectory();let dir=await (await opfs.getDirectoryHandle("proyectos")).getDirectoryHandle(pid);
       const partes=ruta.split("/");for(const s of partes.slice(0,-1))dir=await dir.getDirectoryHandle(s);
       const h=await dir.getFileHandle(partes.at(-1),{create:true}),w=await h.createWritable();
       await w.write(Uint8Array.from(contenido));await w.close();
     });
   },{pid,ruta,contenido});
   await escribirPrueba(fuente,bytes.map(x=>x^1));
   assert.equal((await d.evaluate(()=>journal.prepararRespaldoRenombre(plan,staleA))).estado,"origen-cambio");
   assert.equal((await inspeccionar(5)).estado,"sin-journal");
   await escribirPrueba(fuente,bytes);assert.deepEqual(await snapshot(),original);

   // A real destination appearing after backup: cancellation conserves both
   // (even bytes identical) plus the private backup. The fixture itself added
   // this destination; the host never writes it or removes it.
   const finColision="res/raw/ocupado.dat";
   assert.equal((await preparar(6,finColision)).estado,"solo-respaldo-verificado");
   await escribirPrueba(finColision,bytes);
   const conColision=await snapshot();
   assert.equal((await cancelar(6)).estado,"colision-destino");
   assert.equal((await control.evaluate(()=>filas("respaldos"))).some(r=>r.operacion===op(6)),true);
   assert.deepEqual(await snapshot(),conColision);
   // Quota counts all private stages across operations. No implicit eviction.
   for(let i=7;i<=13;i++)assert.equal((await preparar(i,"res/raw/destino"+i+".dat")).estado,"solo-respaldo-verificado");
   await assert.rejects(preparar(14,"res/raw/destino14.dat"),/Cota de respaldos privados/);
   assert.equal((await control.evaluate(()=>filas("respaldos"))).length,8);
   assert.equal((await inspeccionar(14)).estado,"respaldo-pendiente");
   assert.equal((await cancelar(7)).estado,"cancelado");
   assert.equal((await continuar(14)).estado,"solo-respaldo-verificado");
   assert.equal((await control.evaluate(()=>filas("respaldos"))).length,8);
   assert.deepEqual(await snapshot(),conColision);
   // A private record of exactly the right length but different content is
   // not removable. A same-byte record with another ownership mark is not
   // ours either. These writes target test-only IndexedDB, never OPFS.
   const alterar=async(mode)=>control.evaluate(async({pid,o,mode})=>{
     await navigator.locks.request("apkc-studio:/proyectos/"+pid,async()=>{
       const db=await abrirBD();
       try{await new Promise((resolve,reject)=>{
         const tx=db.transaction(["respaldos"],"readwrite",{durability:"strict"}),s=tx.objectStore("respaldos");
         const q=s.get([pid,o]);q.onsuccess=()=>{
           const r=q.result;
           if(mode==="bytes"){r.datos[0]^=1;}
           else {r.datos[0]^=1;r.marca="propietario-ajeno";}
           s.put(r);
         };tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
       });}finally{db.close();}
     });
   },{pid,o:op(8),mode});
   await alterar("bytes");assert.equal((await inspeccionar(8)).estado,"respaldo-corrupto");
   assert.equal((await cancelar(8)).estado,"respaldo-corrupto");
   await alterar("marca");assert.equal((await inspeccionar(8)).estado,"respaldo-ajeno");
   assert.equal((await cancelar(8)).estado,"respaldo-ajeno");
   assert.equal((await control.evaluate(()=>filas("respaldos"))).length,8);
   assert.deepEqual(await snapshot(),conColision);
   assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
   console.log("Journal OPFS read-only + IDB strict: 3 page closures at durable boundaries, UUID lock wait, CAS stale, unknown/durability veto, same-size source, identical destination, quota, corrupted/foreign private record and recovery; both project trees intact except fixture collision; package="+(overlays.size?"overlay":"exact")+"; touch="+movil);
 }finally{await browser?.close();await new Promise(r=>servidor.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
