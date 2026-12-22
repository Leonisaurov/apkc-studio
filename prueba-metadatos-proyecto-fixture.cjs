const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const s=createServer(async(req,res)=>{
  const p=new URL(req.url,"http://localhost").pathname.slice(1),f=resolve(__dirname,p);
  if(!p)return res.writeHead(200,{"Content-Type":"text/html"}).end("<title>Metadatos fixture</title>");
  if(!f.startsWith(__dirname+sep)||!/^[-a-zA-Z0-9_/]+\.(?:mjs|js)$/.test(p))return res.writeHead(404).end();
  try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(f));}catch{res.end();}
 });
 await new Promise(r=>s.listen(0,"127.0.0.1",r));
 let b;
 try{
  b=await chromium.launch({executablePath:process.env.CHROME});
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await b.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
  const url="http://127.0.0.1:"+s.address().port+"/",externas=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  async function abrir(p=null){
    p??=await ctx.newPage();await p.goto(url);
    await p.evaluate(async()=>{
      const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs");
      window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:a=>a.espacio==="apkc-registro-nuevos-v2-fixture-v1"&&a.version===1});
    });return p;
  }
  const a=await abrir(),c=await abrir(),d=await abrir();
  const identidades=await a.evaluate(async()=>{
    const {zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s);
    const zip=()=>new Blob([zipDelArbol([["AndroidManifest.xml",enc('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.ejemplo.meta"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>')],["res/raw/origen.txt",enc("fuente intacta")]])]);
    return Promise.all([reg.crearDesdeZip(zip(),{nombre:"Original",api:34}),reg.crearDesdeZip(zip(),{nombre:"Otro",api:34})]);
  });
  const [id,otro]=identidades.map(i=>i.id);assert.notEqual(id,otro);
  async function seleccionado(p){return p.evaluate(async id=>{window.host=(await reg.seleccionar(id,2)).host;return host.catalogo();},id);}
  const cat=await seleccionado(a);
  const original=await a.evaluate(id=>reg.consultarMetadatos(id),id);
  assert.equal(original.revision,0);assert.equal(original.papelera,false);
  // CAS race from two windows using exactly the same expected state.
  const r=await Promise.allSettled([a.evaluate(id=>reg.renombrar(id,{nombre:"A",revision:0,nombreEsperado:"Original"}),id),c.evaluate(id=>reg.renombrar(id,{nombre:"B",revision:0,nombreEsperado:"Original"}),id)]);
  assert.equal(r.filter(x=>x.status==="fulfilled").length,1);
  const actual=await c.evaluate(id=>reg.consultarMetadatos(id),id),nombre=actual.identidad.nombre;
  assert.equal(actual.revision,1);
  assert.deepEqual({...actual.identidad,nombre:"Original",actualizadoEn:original.identidad.actualizadoEn},original.identidad);
  assert.equal(await c.evaluate(async id=>(await reg.consultarMetadatos(id)).identidad.nombre,otro),"Otro");
  await assert.rejects(a.evaluate(()=>host.catalogo()),/no certificado/);
  assert.deepEqual(await seleccionado(a),cat);
  const noOp=await c.evaluate(({id,nombre})=>reg.renombrar(id,{nombre:" "+nombre+" ",revision:1,nombreEsperado:nombre}),{id,nombre});assert.equal(noOp.revision,1);
  // Stale writer queued behind metadata transition must not commit later.
  await d.evaluate(async id=>{const {conLeaseCatalogoFixture}=await import("./escritor-snapshot-fixture.mjs");
    window.hold=conLeaseCatalogoFixture(id,()=>new Promise(r=>window.release=r));
  },id);await d.waitForFunction(()=>!!window.release);
  await c.evaluate(({id,nombre})=>{window.move=reg.cambiarPapelera(id,{mover:true,revision:1,nombre}).then(x=>window.trashed=x);},{id,nombre});
  await d.waitForFunction(async id=>(await navigator.locks.query()).pending.filter(x=>x.name==="fixture-v2:catalogo:"+id).length===1,id);
  await a.evaluate(()=>{window.write=host.renombrar(0,"res/raw/origen.txt","res/raw/no.txt").then(()=>window.written=true,e=>window.written=e.message);});
  await d.waitForFunction(async id=>(await navigator.locks.query()).pending.filter(x=>x.name==="fixture-v2:catalogo:"+id).length===2,id);
  await d.evaluate(()=>release());await c.waitForFunction(()=>!!window.trashed);await a.waitForFunction(()=>!!window.written);
  assert.match(await a.evaluate(()=>written),/no certificado/);
  const papelera=await c.evaluate(id=>reg.consultarMetadatos(id),id);assert.equal(papelera.revision,2);assert.equal(papelera.papelera,true);
  assert.equal(await c.evaluate(async id=>(await reg.consultar(id)).estado,id),"bloqueado");
  await assert.rejects(c.evaluate(id=>reg.seleccionar(id,2),id),/papelera/);
  await assert.rejects(c.evaluate(async id=>{
    const {crearSelectorProveedorProyecto}=await import("./selector-proveedor-proyecto.mjs");
    const selector=crearSelectorProveedorProyecto({leerLegacy:async()=>null,
      abrirLegacy:()=>{throw Error("fallback indebido");},leerVersionado:id=>reg.consultar(id),
      abrirVersionado:r=>reg.seleccionar(r.identidad.id,r.versionLector),permitirVersionado:"laboratorio"});
    return selector(id);
  },id),/bloqueado; no hay fallback/);

  await assert.rejects(c.evaluate(id=>reg.reanudar(id),id),/papelera/);
  assert.deepEqual((await c.evaluate(()=>reg.listarMetadatos({papelera:true}))).map(x=>x.identidad.id),[id]);
  assert.deepEqual((await c.evaluate(()=>reg.listar())).map(x=>x.identidad.id),[otro]);
  await abrir(c);
  const restaurado=await c.evaluate(({id,nombre})=>reg.cambiarPapelera(id,{mover:false,revision:2,nombre}),{id,nombre});
  assert.equal(restaurado.revision,3);assert.equal(restaurado.papelera,false);
  await assert.rejects(c.evaluate(({id,nombre})=>reg.renombrar(id,{nombre:"Tarde",revision:1,nombreEsperado:nombre}),{id,nombre}),/cambió/);
  assert.deepEqual(await seleccionado(c),cat);
  const archivo=await c.evaluate(async()=>new TextDecoder().decode((await host.leerDocumento("res/raw/origen.txt")).datos));assert.equal(archivo,"fuente intacta");
  await assert.rejects(a.evaluate(()=>host.catalogo()),/no certificado/);
  // Compatibilidad de la fila v1 real anterior a la extensión, y rechazo
  // de una fila parcial en vez de interpretarla como activa.
  await c.evaluate(async otro=>{
    const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-registro-nuevos-v2-fixture-v1",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
    async function editar(fn){return new Promise((r,j)=>{const t=db.transaction("proyectos","readwrite"),s=t.objectStore("proyectos"),q=s.get(otro);
      q.onsuccess=()=>{const x=q.result;fn(x);s.put(x);};t.oncomplete=r;t.onabort=()=>j(t.error);});}
    await editar(x=>{delete x.revisionMetadatos;delete x.papelera;});
    const viejo=await reg.consultarMetadatos(otro);if(viejo.revision!==0||viejo.papelera)throw Error("Fila v1 incompatible.");
    const nuevo=await reg.renombrar(otro,{nombre:"Otro renombrado",nombreEsperado:"Otro",revision:0});
    if(nuevo.revision!==1)throw Error("CAS de fila v1 falló.");
    await editar(x=>{delete x.papelera;});db.close();
  },otro);
  await assert.rejects(c.evaluate(id=>reg.consultarMetadatos(id),otro),/Metadatos.*inválidos/);
  assert.deepEqual(externas,[]);
  console.log("PASS: CAS multiwindow, revisión anti-ABA, papelera restaurable, bloqueo escritor pendiente, UUID/archivos preservados; touch="+touch);
 }finally{await b?.close();await new Promise(r=>s.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
