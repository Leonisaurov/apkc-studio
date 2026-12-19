const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile, realpath } = require("node:fs/promises");
const { extname, resolve, sep } = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const dist = await realpath(process.argv[2]);
  const prefijo = "/apkc-studio/";
  const mime = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript",
    ".xml":"application/xml", ".css":"text/css", ".json":"application/json", ".wasm":"application/wasm" };
  const servidor = createServer(async (req, res) => {
    const ruta = new URL(req.url, "http://127.0.0.1").pathname;
    if (!ruta.startsWith(prefijo)) return res.writeHead(404).end();
    const local = resolve(dist, ruta.slice(prefijo.length) || "index.html");
    if (!local.startsWith(dist+sep)) return res.writeHead(404).end();
    try {
      const bytes=await readFile(local);
      res.writeHead(200, {
        "Content-Type": mime[extname(local)] || "application/octet-stream",
        "Cross-Origin-Opener-Policy":"same-origin", "Cross-Origin-Embedder-Policy":"require-corp",
      }).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
  let navegador;
  try {
    navegador = await chromium.launch({executablePath:process.env.CHROME});
    const contexto = await navegador.newContext();
    const url = "http://127.0.0.1:"+servidor.address().port+prefijo;
    await contexto.route("**/*",r=>r.request().url().startsWith(url) ? r.continue() : r.abort());
    const abrir = async()=>{
      const p=await contexto.newPage();
      await p.goto(url);
      await p.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
      return p;
    };
    const a=await abrir();
    const b=await abrir();
    const lectura=(pagina,ruta)=>pagina.evaluate(async ruta=>{
      const partes=ruta.split("/");
      let dir=await navigator.storage.getDirectory();
      try{
        for(const p of partes.slice(0,-1)) dir=await dir.getDirectoryHandle(p);
        const item=await dir.getFileHandle(partes.at(-1));
        return [...new Uint8Array(await (await item.getFile()).arrayBuffer())];
      }catch(e){if(e.name==="NotFoundError")return null;throw e}
    },ruta);

    const ids=["123e4567-e89b-42d3-a456-426614174021","123e4567-e89b-42d3-a456-426614174022",
      "123e4567-e89b-42d3-a456-426614174023","123e4567-e89b-42d3-a456-426614174024"];
    const ruta=id=>"proyectos/"+id;
    const xml='<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.ejemplo.app">'+
      '<uses-sdk android:minSdkVersion="23" android:targetSdkVersion="34"/><application/></manifest>';
    const datos={nombre:"Copia de prueba",build:{minSdk:23,targetSdk:34,compileSdk:34}};
    const conectar=(pagina,id)=>pagina.evaluate(async id=>{
      const {hospedador}=await import("./pestana.js");
      const {abrirRegistroCopias, crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
      window.qaRegistro?.cerrar();
      const registro=window.qaRegistro=await abrirRegistroCopias();
      window.qaCopia=crearCopiaProyectoLegacy({
        fs:hospedador, registro, generarId:()=>id,
        generacionActual:()=>localStorage.getItem("apkc-studio:generacion-proyecto-v1") || "inicial",
      });
    },id);
    const preparar=(pagina,d=datos)=>pagina.evaluate(async datos=>{
      window.qaTicket=await qaCopia.preparar(datos);
      return { id:qaTicket.identidad.id, bytes:qaTicket.bytes, paquete:qaTicket.identidad.package, estado:qaTicket.estado };
    },d);
    const confirmar=pagina=>pagina.evaluate(()=>qaCopia.confirmar(qaTicket));
    const motivo=pagina=>pagina.evaluate(async()=>{
      try { return (await qaCopia.confirmar(qaTicket))?.estado; }
      catch(e){return e.codigo || e.name}
    });
    const listar=pagina=>pagina.evaluate(()=>qaCopia.listar());
    const guardar=async(pagina,path,valor)=>pagina.evaluate(async({path,valor})=>{
      const {hospedador}=await import("./pestana.js");
      const r=await navigator.locks.request("apkc-studio:/proyecto",()=>hospedador.escribir(path,new TextEncoder().encode(valor)));
      if(r.tipo==="error")throw Error(r.error);
    },{path,valor});
    const recargar=async(pagina,id)=>{
      await pagina.reload();
      await pagina.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
      await conectar(pagina,id);
    };
    const raizGuardada = "/proyecto/AndroidManifest.xml";
    await guardar(a,raizGuardada,xml);
    await guardar(a,"/proyecto/res/raw/copia.txt","uno");
    await conectar(a,ids[0]);
    await conectar(b,ids[1]);

    await assert.rejects(preparar(a,{...datos,build:{...datos.build,minSdk:21}}),/no coincide con el manifiesto/);
    const antes=await preparar(a);
    const concurrente=await preparar(b);
    assert.equal(antes.paquete,"com.ejemplo.app");
    assert.equal(antes.estado,"nueva");
    assert.equal(await a.evaluate(async()=>{
      try{ await qaCopia.confirmar({...qaTicket}); }catch(e){ return e.codigo; }
    }),"SIN_CONFIRMACION");
    assert.equal(await a.evaluate(async()=>{
      const {crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
      try{ crearCopiaProyectoLegacy({locks:null}); }catch(e){ return e.codigo; }
    }),"SIN_CANDADO");
    assert.equal(concurrente.id,ids[1]);
    assert.equal(await lectura(a,ruta(ids[0])+"/AndroidManifest.xml"),null,"Preparar no escribe una copia");
    assert.deepEqual(await listar(b),[],"Preparar no registra un proyecto");
    const respuestas=await Promise.all([confirmar(a),confirmar(b)]);
    const quien=respuestas.find(r=>r.estado==="migrado");
    const mismo=respuestas.find(r=>r.estado==="ya-registrada");
    assert.ok(quien&&mismo);
    assert.equal(mismo.identidad.id,quien.identidad.id);
    assert.deepEqual(await lectura(b,ruta(quien.identidad.id)+"/AndroidManifest.xml"),[...Buffer.from(xml)]);
    assert.deepEqual(await lectura(b,"proyecto/AndroidManifest.xml"),[...Buffer.from(xml)]);
    await recargar(a,ids[0]);
    assert.deepEqual((await listar(a)).map(p=>p.id),[quien.identidad.id]);
    console.log("PASS: confirmación explícita, doble clic en dos pestañas, una sola copia y registro tras recarga");

    await guardar(b,"/proyecto/res/raw/copia.txt","dos");
    await conectar(a,ids[2]);
    await preparar(a);
    await guardar(b,"/proyecto/res/raw/copia.txt","tres");
    assert.equal(await motivo(a),"LEGACY_CAMBIO");
    assert.equal(await lectura(b,ruta(ids[2])+"/AndroidManifest.xml"),null);
    const ticketCopia=await preparar(a);
    assert.equal(ticketCopia.id,ids[2]);
    // Abortar la transacción de IDB después de la copia OPFS, antes del commit final.
    await a.evaluate(()=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(...args){
        const r=put.apply(this,args);
        if(this.name==="copias" && args[0]?.estado==="lista") this.transaction.abort();
        return r;
      };
    });
    assert.equal(await motivo(a),"AbortError");
    assert.equal((await listar(b)).length,1,"Un registro abortado no aparece como copia terminada");
    assert.deepEqual(await lectura(b,ruta(ids[2])+"/res/raw/copia.txt"),[...Buffer.from("tres")]);
    await recargar(a,ids[3]);
    const recuperada=await preparar(a);
    assert.equal(recuperada.id,ids[2],"El reintento recupera la reserva y no asigna otro UUID");
    assert.equal(recuperada.estado,"pendiente");
    assert.equal((await confirmar(a)).estado,"reutilizado");
    assert.equal((await listar(b)).length,2);
    console.log("PASS: consentimiento desactualizado no escribe; aborto real de IndexedDB permite recuperar la misma copia");

    await guardar(b,"/proyecto/res/raw/copia.txt","cuatro");
    await conectar(a,ids[3]);
    await preparar(a);
    await a.evaluate(()=>{
      const add=IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add=function(...args){
        if(this.name==="copias") throw new DOMException("Cuota de prueba","QuotaExceededError");
        return add.apply(this,args);
      };
    });
    assert.equal(await motivo(a),"QuotaExceededError");
    assert.equal(await lectura(b,ruta(ids[3])+"/AndroidManifest.xml"),null,"Sin reserva confirmada no se escribe en OPFS");
    assert.deepEqual(await lectura(b,"proyecto/res/raw/copia.txt"),[...Buffer.from("cuatro")]);
    await recargar(a,ids[3]);
    await preparar(a);
    await b.evaluate(()=>localStorage.setItem("apkc-studio:generacion-proyecto-v1",crypto.randomUUID()));
    assert.equal(await motivo(a),"LEGACY_CAMBIO","Un reemplazo con los mismos bytes también invalida el consentimiento");
    assert.equal(await lectura(b,ruta(ids[3])+"/AndroidManifest.xml"),null);
    assert.equal((await listar(b)).length,2);
    console.log("PASS: cuota simulada antes de reservar y proyecto reemplazado conservan el original y las copias previas");
    await a.evaluate(async()=>{
      const {abrir}=await import("./pestana.js");
      location.hash="#pestana";
      await abrir("/proyecto/AndroidManifest.xml");
    });
    await a.waitForFunction(()=>{
      const codigo=document.querySelector("#codigo");
      return !codigo.readOnly && window.estadoPestana.ruta==="/proyecto/AndroidManifest.xml" &&
        codigo.value.includes("com.ejemplo.app");
    });
    const borrador="<manifest>";
    await a.locator("#codigo").fill(borrador);
    await preparar(a);
    const copia=await confirmar(a);
    assert.equal(copia.estado,"migrado");
    assert.deepEqual(await lectura(b,ruta(ids[3])+"/AndroidManifest.xml"),[...Buffer.from(xml)]);
    assert.deepEqual(await lectura(a,"proyecto/AndroidManifest.xml"),[...Buffer.from(xml)]);
    assert.equal(await a.locator("#codigo").inputValue(),borrador);
    console.log("PASS: la copia usa los bytes guardados y no toma ni reemplaza el borrador visible del editor");
    const descargar=(pagina,id)=>pagina.evaluate(async id=>{
      const {leerZip}=await import("./proyecto.js");
      try{
        const zip=await qaCopia.empaquetar(id);
        const entradas=await leerZip(zip.bytes);
        return {nombre:zip.nombre, manifiesto:new TextDecoder().decode(
          entradas.find(e=>e.ruta==="AndroidManifest.xml").datos),
          contenido:new TextDecoder().decode(entradas.find(e=>e.ruta==="res/raw/copia.txt").datos)};
      }catch(e){return {codigo:e.codigo}};
    },id);
    const zip=await descargar(a,quien.identidad.id);
    assert.deepEqual(zip,{nombre:"com.ejemplo.app.zip",manifiesto:xml,contenido:"uno"});
    assert.deepEqual(await descargar(a,"no-existe"),{codigo:"COPIA_NO_REGISTRADA"});
    await guardar(b,"/"+ruta(quien.identidad.id)+"/res/raw/copia.txt","modificación externa");
    assert.deepEqual(await descargar(a,quien.identidad.id),{codigo:"COPIA_CAMBIO"});
    assert.deepEqual(await lectura(b,ruta(quien.identidad.id)+"/res/raw/copia.txt"),
      [...Buffer.from("modificación externa")]);
    assert.equal(await a.locator("#codigo").inputValue(),borrador);
    console.log("PASS: ZIP desde la copia registrada, no desde el proyecto activo; se rechazan datos modificados");


  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
