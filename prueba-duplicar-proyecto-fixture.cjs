const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep}=require("node:path");
const {chromium}=require("playwright");

(async()=>{
 const s=createServer(async(req,res)=>{
  const p=new URL(req.url,"http://localhost").pathname.slice(1),f=resolve(__dirname,p);
  if(!p)return res.writeHead(200,{"Content-Type":"text/html"}).end("<title>Duplicar proyecto fixture</title>");
  if(!f.startsWith(__dirname+sep)||!/^[-a-zA-Z0-9_/]+\.(?:mjs|js)$/.test(p))return res.writeHead(404).end();
  try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(f));}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>s.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
  const url="http://127.0.0.1:"+s.address().port+"/",externas=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  async function abrir(p=null,interrupcion=null){
   p??=await ctx.newPage();await p.goto(url);
   await p.evaluate(async interrupcion=>{
    const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs");
    window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:a=>a.espacio==="apkc-registro-nuevos-v2-fixture-v1"&&a.version===1,
      alFase:(fase,identidad)=>{if(fase===interrupcion){window.interrumpida=identidad.id;throw Error("Corte controlado");}}});
    window.leer=async id=>{
      const host=(await reg.seleccionar(id,2)).host;
      const [m,c]=await Promise.all([host.leer(),host.catalogo()]);
      return {revision:m.revision,filas:m.filas.map(f=>[f.ruta,[...f.datos]]),refs:c.filas.map(f=>[f.documento,f.blob]),cat:c};
    };
   },interrupcion);return p;
  }
  const a=await abrir(),b=await abrir();
  console.log("Fixture listo");
  const id=await a.evaluate(async()=>{
    const {zipDelArbol}=await import("./proyecto.js"),enc=x=>new TextEncoder().encode(x);
    return (await reg.crearDesdeZip(new Blob([zipDelArbol([
      ["AndroidManifest.xml",enc('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.ejemplo.duplicacion"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>')],
      ["res/raw/origen.txt",enc("guardado original")],["res/raw/binary.bin",new Uint8Array([0,255,128,13,10])],
      ["llaves/privada.jks",enc("no importar")],["build/app.apk",enc("no importar")]
    ])]),{nombre:"Original",api:34})).id;
  });
  const antes=await a.evaluate(id=>leer(id),id);
  assert.equal(antes.filas.length,3);
  console.log("Origen importado y entradas privadas excluidas");
  await a.evaluate(async id=>{
    const host=(await reg.seleccionar(id,2)).host;
    await host.renombrar(0,"res/raw/origen.txt","res/raw/actual.txt");
    const anterior=(await host.leerDocumento("res/raw/actual.txt")).datos;
    await host.aplicarLote({revision:1,operacion:crypto.randomUUID(),cambios:[{ruta:"res/raw/actual.txt",anterior,datos:new TextEncoder().encode("guardado actualizado")}]});
  },id);
  const guardado=await a.evaluate(id=>leer(id),id);assert.equal(guardado.revision,2);
  // Crear un journal de edición aún no confirmado. Ni sus bytes ni su
  // identidad deben formar parte de la captura comprometida.
  await a.evaluate(async id=>{
    const host=(await reg.seleccionar(id,2)).host,ref=await host.leerDocumento("res/raw/actual.txt");
    await host.prepararEdicion({revision:ref.revision,documento:ref.documento,ruta:ref.ruta,blob:ref.blob,
      antes:ref.datos,datos:new TextEncoder().encode("edición no confirmada")});
  },id);
  assert.deepEqual(await a.evaluate(id=>leer(id),id),guardado);
  const opcion={nombre:"Copia",revision:0,nombreEsperado:"Original",revisionSnapshot:2};
  const stale=await b.evaluate(id=>reg.listar(),id);
  await assert.rejects(b.evaluate(({id,opcion})=>reg.duplicar(id,{...opcion,revisionSnapshot:0}),{id,opcion}),/fuentes cambió/);
  assert.deepEqual(await b.evaluate(()=>reg.listar()),stale);
  await a.evaluate(id=>reg.renombrar(id,{nombre:"Renombrado",revision:0,nombreEsperado:"Original"}),id);
  await assert.rejects(b.evaluate(({id,opcion})=>reg.duplicar(id,opcion),{id,opcion}),/cambió/);
  const actual={...opcion,revision:1,nombreEsperado:"Renombrado"};
  console.log("Revisiones obsoletas rechazadas");
  const copia=await b.evaluate(({id,actual})=>reg.duplicar(id,actual),{id,actual});
  assert.notEqual(copia.id,id);assert.equal(copia.root,"/proyectos/"+copia.id);assert.equal(copia.nombre,"Copia");
  assert.equal(copia.package,"com.ejemplo.duplicacion");assert.equal(copia.build.compileSdk,34);
  const copiada=await b.evaluate(id=>leer(id),copia.id);
  assert.equal(copiada.revision,0);assert.deepEqual(copiada.filas,guardado.filas);
  assert.ok(copiada.refs.flat().every(ref=>!guardado.refs.flat().includes(ref)));
  assert.deepEqual(await a.evaluate(id=>leer(id),id),guardado);
  const journals=await b.evaluate(async ({id,copia})=>{
    const original=(await reg.seleccionar(id,2)).host,destino=(await reg.seleccionar(copia,2)).host;
    return {original:await original.listarOperaciones(),copia:await destino.listarOperaciones()};
  },{id,copia:copia.id});
  assert.equal(journals.original.length,1);assert.equal(journals.original[0].estado,"preparado");assert.deepEqual(journals.copia,[]);
  // Interrupción después de persistir la captura pendiente. El origen cambia
  // posteriormente; reanudar debe usar bytes pendientes verificados, no releerlo.
  console.log("Copia exacta verificada");
  const c=await abrir(null,"pendiente");
  await assert.rejects(c.evaluate(({id,actual})=>reg.duplicar(id,{...actual,nombre:"Recuperada"}),{id,actual}),/Corte controlado/);
  const pendiente=await c.evaluate(()=>window.interrumpida);
  await assert.rejects(c.evaluate(id=>reg.seleccionar(id,2),pendiente),/pendiente/);
  await a.evaluate(async id=>{
    const host=(await reg.seleccionar(id,2)).host;
    await host.renombrar(2,"res/raw/actual.txt","res/raw/posterior.txt");
  },id);
  await c.close();await abrir(b);
  const recuperada=await b.evaluate(id=>reg.reanudar(id),pendiente);
  assert.equal(recuperada.nombre,"Recuperada");
  assert.deepEqual((await b.evaluate(id=>leer(id),pendiente)).filas,guardado.filas);
  assert.equal((await a.evaluate(id=>leer(id),id)).revision,3);
  console.log("Pendiente recuperado sin releer origen");
  // Una selección válida al solicitar el lease no puede superar un
  // cambio de metadatos que estaba en la cola antes de la duplicación.
  const d=await abrir();
  await d.evaluate(async id=>{
    const {conLeaseCatalogoFixture}=await import("./escritor-snapshot-fixture.mjs");
    window.hold=conLeaseCatalogoFixture(id,()=>new Promise(r=>window.release=r));
  },id);
  await d.waitForFunction(()=>typeof window.release==="function");
  await a.evaluate(id=>{window.rename=reg.renombrar(id,{nombre:"Actualizado",revision:1,nombreEsperado:"Renombrado"}).then(()=>window.renamed=true);},id);
  await d.waitForFunction(async id=>(await navigator.locks.query()).pending.filter(x=>x.name==="fixture-v2:catalogo:"+id).length===1,id);
  await b.evaluate(({id,actual})=>{window.dupe=reg.duplicar(id,{...actual,revisionSnapshot:3}).then(()=>window.duplicada=true,e=>window.duplicada=e.message);},{id,actual});
  await d.waitForFunction(async id=>(await navigator.locks.query()).pending.filter(x=>x.name==="fixture-v2:catalogo:"+id).length===2,id);
  await d.evaluate(()=>release());
  await a.waitForFunction(()=>!!window.renamed);await b.waitForFunction(()=>!!window.duplicada);
  assert.match(await b.evaluate(()=>window.duplicada),/cambió/);
  const ultimas={...actual,revision:2,nombreEsperado:"Actualizado"};
  // Una ruta privada introducida por otra operación fixture no se copia
  // silenciosamente ni se registra un destino incompleto.
  await a.evaluate(async id=>{
    const host=(await reg.seleccionar(id,2)).host;
    await host.aplicarLote({revision:3,operacion:crypto.randomUUID(),cambios:[{ruta:"llaves/privada.jks",anterior:null,datos:new Uint8Array([4,5,6])}]});
  },id);
  const sinDuplicacion=await b.evaluate(()=>reg.listar());
  await assert.rejects(b.evaluate(({id,ultimas})=>reg.duplicar(id,{...ultimas,revisionSnapshot:4}),{id,ultimas}),/no exportables/);
  assert.deepEqual(await b.evaluate(()=>reg.listar()),sinDuplicacion);
  await a.evaluate(id=>reg.cambiarPapelera(id,{mover:true,revision:2,nombre:"Actualizado"}),id);
  await assert.rejects(b.evaluate(({id,ultimas})=>reg.duplicar(id,{...ultimas,revision:3,revisionSnapshot:4}),{id,ultimas}),/activo/);
  assert.deepEqual(await b.evaluate(async()=>{const dbs=await indexedDB.databases();return dbs.map(x=>x.name).sort();}),[
    "apkc-escritor-snapshot-fixture-v2","apkc-registro-nuevos-v2-fixture-v1"]);
  assert.deepEqual(externas,[]);
  console.log("PASS: duplicación exacta del snapshot comprometido, UUID/objetos nuevos, CAS metadata y fuentes, rechazo de privados y papelera, recuperación pendiente independiente del origen; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>s.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
