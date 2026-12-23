// Product UUID provider, actual Web Locks + OPFS, synthetic origin only.
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,sep,extname}=require('node:path');
const {chromium}=require('playwright');
(async()=>{
 const root=resolve(process.argv[2]||__dirname),mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json'};
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,'http://localhost').pathname.slice(1),headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
   if(rel==='control.html')return res.writeHead(200,{...headers,'Content-Type':'text/html'}).end('<!doctype html><title>UUID presence</title>');
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{res.writeHead(200,{...headers,'Content-Type':mime[extname(f)]}).end(await readFile(f));}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
  const url='http://127.0.0.1:'+server.address().port+'/',errores=[],externas=[];
  ctx.on('page',p=>p.on('pageerror',e=>errores.push(e.message)));
  await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const nueva=async()=>{const p=await ctx.newPage();await p.goto(url+'control.html');return p;};
  const control=await nueva();
  console.log("Chromium ready; creating two projects");
  const [id,vecino]=await control.evaluate(async()=>{
    const {zipDelArbol}=await import('./proyecto.js'),{importarProyectoEditableZip}=await import('./proyecto-editable-opfs.mjs');
    const enc=s=>new TextEncoder().encode(s),xml='<manifest package="com.ejemplo.presencia" xmlns:a="http://schemas.android.com/apk/res/android"><uses-sdk a:minSdkVersion="21" a:targetSdkVersion="34"/><application/></manifest>';
    const crear=async nombre=>(await importarProyectoEditableZip(new Blob([zipDelArbol([['AndroidManifest.xml',enc(xml)],['res/raw/nota.txt',enc(nombre+' original')]])]),{nombre,api:34})).identidad.id;
    return [await crear('A'),await crear('B')];
  });
  const nombre='apkc-studio:presencia-editor-proyecto:'+id,candado='apkc-studio:/proyectos/'+id;
  console.log("Opening direct provider");
  const directo=await nueva();
  await directo.evaluate(async id=>{
    const {abrirProveedorEditorCopia}=await import('./proveedor-editor-copia.mjs');
    window.p=await abrirProveedorEditorCopia(id);
    window.segundoProveedor=await abrirProveedorEditorCopia(id); // exactly one default lease per UUID/page
    window.doc=p.crearDocumentos({programar:()=>Symbol(),cancelar:()=>{}});
    const r=p.archivos.ruta('res/raw/nota.txt');
    let rechazado=false;try{await p.archivos.fs.escribir(r,new TextEncoder().encode('NO autorizado por candado'));}catch(e){rechazado=/fuera del candado/.test(e.message);}
    if(!rechazado)throw Error('Product raw write was not denied');
    await doc.abrirRuta(r);if(doc.estado(r).texto!=='A original')throw Error('Raw write changed fixture');
    doc.cambiarTexto(r,'A borrador privado');
    if(!doc.estado(r).sucio)throw Error('Fixture not dirty');
  },id);
  const foto=()=>control.evaluate(async()=>navigator.locks.query());
  assert.equal((await foto()).held.filter(x=>x.name===nombre&&x.mode==='shared').length,1);
  const rechazos=await control.evaluate(async id=>{
    const {crearGuardaPresenciaRenombre}=await import('./presencia-editor-renombre.mjs');
    const probar=async alcance=>{try{await crearGuardaPresenciaRenombre(id,alcance).conExclusiva(id,()=>{throw Error('UNEXPECTED callback')});return 'wrong';}catch(e){return e.message;}};
    return [await probar({}),await probar({certificarAlcance:()=>true})];
  },id);
  assert.match(rechazos[0],/certificar el alcance/);assert.match(rechazos[1],/editor cooperativo abierto/);
  // Current product UI retains the same lease without a duplicate and is
  // unable to present or run a file rename. Source is saved explicitly only.
  console.log("Opening product UI");
  const ui=await ctx.newPage();await ui.goto(url+'editor-copia.html#'+id);
  await ui.locator('#borradores-privados-copia').waitFor();
  assert.equal((await foto()).held.filter(x=>x.name===nombre&&x.mode==='shared').length,2);
  assert.equal(await ui.locator('#renombrar-archivo-fixture').count(),0);
  // Resource-symbol XML renaming is a separate existing operation, not file rename.
  assert.equal(await directo.evaluate(()=>typeof p.renombrarArchivo),"undefined");
  await ui.close();
  // A forged/mismatched/expired lease cannot cross the provider boundary.
  assert.deepEqual(await control.evaluate(async({id,vecino})=>{
    const {abrirProveedorEditorCopia}=await import('./proveedor-editor-copia.mjs'),{adquirirPresenciaEditor}=await import('./presencia-editor-renombre.mjs');
    const err=async f=>{try{await f();return false;}catch{return true;}};
    const falsa=await err(()=>abrirProveedorEditorCopia(id,{presencia:{proyecto:id,vigente:()=>true}}));
    const ajena=await adquirirPresenciaEditor(vecino),otra=await err(()=>abrirProveedorEditorCopia(id,{presencia:ajena}));ajena.liberar();
    const propia=await adquirirPresenciaEditor(id);const p=await abrirProveedorEditorCopia(id,{presencia:propia});propia.liberar();
    const caducada=await err(()=>p.archivos.fs.leer(p.archivos.ruta('res/raw/nota.txt')));
    const crear=await err(()=>p.crearDocumentos());
    return [falsa,otra,caducada,crear];
  },{id,vecino}),[true,true,true,true]);
  console.log("Closing direct provider and checking lease release");
  await directo.close();
  await control.waitForFunction(async n=>!(await navigator.locks.query()).held.some(x=>x.name===n),nombre);
  // Only a synthetic closed-origin attestation authorizes this test exclusive
  // lease; product's default remains unavailable. Hold it without project lock
  // and show that new UUID provider and dependency-writer capture both queue
  // for presence first; no ordinary lock acquisition can slip ahead.
  await control.evaluate(async id=>{
    const {crearGuardaPresenciaRenombre}=await import('./presencia-editor-renombre.mjs');
    const {conCapturaGuardada}=await import('./proyecto-editable-opfs.mjs');
    window.exclusiva=crearGuardaPresenciaRenombre(id,{certificarAlcance:()=>true}).conExclusiva(id,async lease=>{
      window.exclusiveToken=lease;
      window.capturaConExclusiva=await conCapturaGuardada(id,undefined,async captura=>{
        const {held,pending}=await navigator.locks.query();
        return {id:captura.identidad.id,ambos:held.some(x=>x.name==='apkc-studio:presencia-editor-proyecto:'+id&&x.mode==='exclusive')&&held.some(x=>x.name==='apkc-studio:/proyectos/'+id&&x.mode==='exclusive'),sinAnidado:!pending.some(x=>x.name==='apkc-studio:presencia-editor-proyecto:'+id)};
      },{presenciaExclusiva:lease});
      window.held=true;await new Promise(r=>window.soltar=r);return true;
    });
  },id);await control.waitForFunction(()=>window.held===true);
  assert.deepEqual(await control.evaluate(()=>window.capturaConExclusiva),{id,ambos:true,sinAnidado:true});
  const rechazaExclusiva=await control.evaluate(async({id,vecino})=>{
    const {conCapturaGuardada}=await import('./proyecto-editable-opfs.mjs');
    const {adquirirPresenciaEditor}=await import('./presencia-editor-renombre.mjs');
    const err=async (p,lease)=>{try{await conCapturaGuardada(p,undefined,()=>{throw Error('UNEXPECTED callback')},{presenciaExclusiva:lease});return false;}catch(e){return /exclusiva de captura inválida o vencida/.test(e.message);}};
    const fabricada=await err(id,{}),ajena=await err(vecino,window.exclusiveToken);
    const compartida=await adquirirPresenciaEditor(vecino),noExclusiva=await err(vecino,compartida);compartida.liberar();
    return [fabricada,ajena,noExclusiva];
  },{id,vecino});assert.deepEqual(rechazaExclusiva,[true,true,true]);
  console.log("Holding experimental exclusive presence; opening provider and dependency writer");
  const lector=await nueva(),escritor=await nueva();
  await lector.evaluate(id=>{window.obtenido=false;window.tarea=(async()=>{const {abrirProveedorEditorCopia}=await import('./proveedor-editor-copia.mjs');window.p=await abrirProveedorEditorCopia(id);window.obtenido=true;return true;})();},id);
  await escritor.evaluate(id=>{window.finalizado=false;window.tarea=(async()=>{
    const {crearLockDependenciasCopia}=await import('./proyecto-editable-opfs.mjs');
    try{await crearLockDependenciasCopia(id,new TextEncoder().encode('{}'));return 'unexpected';}catch(e){return e.message;}finally{window.finalizado=true;}
  })();},id);
  await control.waitForFunction(async({nombre,candado})=>{
    const {held,pending}=await navigator.locks.query();return held.some(x=>x.name===nombre&&x.mode==='exclusive')&&pending.filter(x=>x.name===nombre&&x.mode==='shared').length===2&&!held.some(x=>x.name===candado)&&!pending.some(x=>x.name===candado);
  },{nombre,candado});
  assert.equal(await lector.evaluate(()=>window.obtenido),false);assert.equal(await escritor.evaluate(()=>window.finalizado),false);
  const otro=await nueva();assert.equal(await otro.evaluate(async vecino=>{
    const {abrirProveedorEditorCopia}=await import('./proveedor-editor-copia.mjs');const p=await abrirProveedorEditorCopia(vecino);const f=await p.archivos.fs.leer(p.archivos.ruta('res/raw/nota.txt'));return new TextDecoder().decode(f.bytes);
  },vecino),'B original');await otro.close();
  console.log("Both queued; independent UUID succeeded; releasing");
  await control.evaluate(()=>window.soltar());assert.equal(await control.evaluate(()=>window.exclusiva),true);
  assert.equal(await control.evaluate(async id=>{
    const {conCapturaGuardada}=await import('./proyecto-editable-opfs.mjs');
    try{await conCapturaGuardada(id,undefined,()=>{throw Error('UNEXPECTED callback')},{presenciaExclusiva:window.exclusiveToken});return false;}catch(e){return /exclusiva de captura inválida o vencida/.test(e.message);}
  },id),true);
  assert.equal(await lector.evaluate(()=>window.tarea),true);assert.notEqual(await escritor.evaluate(()=>window.tarea),'unexpected');
  const original=await lector.evaluate(async()=>{
    const f=await p.archivos.fs.leer(p.archivos.ruta('res/raw/nota.txt'));return new TextDecoder().decode(f.bytes);
  });assert.equal(original,'A original');
  const documentos=await lector.evaluate(async()=>{
    const docs=p.crearDocumentos({programar:()=>Symbol(),cancelar:()=>{}}),r=p.archivos.ruta('res/raw/nota.txt');await docs.abrirRuta(r);docs.cambiarTexto(r,'A guardado explícito');return (await docs.guardar(r)).ok;
  });assert.equal(documentos,true);
  await lector.close();await escritor.close();await control.waitForFunction(async n=>!(await navigator.locks.query()).held.some(x=>x.name===n),nombre);
  // Even if trusted host forgets to await the nested operation, it must
  // not release exclusive presence while that capture holds the project lock.
  await control.evaluate(async id=>{
    const {crearGuardaPresenciaRenombre}=await import('./presencia-editor-renombre.mjs');
    const {conCapturaGuardada}=await import('./proyecto-editable-opfs.mjs');
    window.detachedGuard=crearGuardaPresenciaRenombre(id,{certificarAlcance:()=>true}).conExclusiva(id,lease=>{
      window.detachedToken=lease;
      window.detachedCapture=conCapturaGuardada(id,undefined,async captura=>{
        window.detachedReady=true;await new Promise(r=>window.finishDetached=r);return captura.identidad.id;
      },{presenciaExclusiva:lease});
      return 'callback returned';
    }).then(x=>{window.detachedGuardDone=true;return x;});
  },id);
  await control.waitForFunction(()=>window.detachedReady===true);
  assert.equal(await control.evaluate(()=>window.detachedGuardDone===true),false);
  assert.equal((await foto()).held.filter(x=>[nombre,candado].includes(x.name)&&x.mode==='exclusive').length,2);
  assert.equal(await control.evaluate(async id=>{
    const {conCapturaGuardada}=await import('./proyecto-editable-opfs.mjs');
    try{await conCapturaGuardada(id,undefined,()=>{throw Error('UNEXPECTED callback')},{presenciaExclusiva:window.detachedToken});return false;}catch(e){return /exclusiva de captura inválida o vencida/.test(e.message);}
  },id),true);
  await control.evaluate(()=>window.finishDetached());
  assert.equal(await control.evaluate(()=>window.detachedCapture),id);
  assert.equal(await control.evaluate(()=>window.detachedGuard),'callback returned');
  await control.waitForFunction(async n=>!(await navigator.locks.query()).held.some(x=>x.name===n),nombre);
  assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
  console.log('PASS provider presence: real UUID direct store, one UI lease, forged/expired rejection, two waiting operations, independent UUID, explicit save, branded exclusive capture, deferred release; touch='+touch);
 }finally{await browser?.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
