const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile, realpath } = require("node:fs/promises");
const { extname, resolve, sep } = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const dist = await realpath(process.argv[2]);
  const mime = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript",
    ".xml":"application/xml", ".css":"text/css", ".json":"application/json", ".wasm":"application/wasm" };
  const servidor = createServer(async (req, res) => {
    const ruta = new URL(req.url, "http://127.0.0.1").pathname;
    const local = resolve(dist, "."+(ruta === "/" ? "/index.html" : ruta));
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
    const url = "http://127.0.0.1:"+servidor.address().port;
    await contexto.route("**/*",r=>r.request().url().startsWith(url+"/") ? r.continue() : r.abort());
    const abrir = async()=>{
      const p=await contexto.newPage();
      await p.goto(url);
      await p.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
      return p;
    };
    const a=await abrir();
    const b=await abrir();
    const manifiesto='<manifest package="com.ejemplo.app"><application/></manifest>';
    const id="123e4567-e89b-42d3-a456-426614174011";
    const idOtro="123e4567-e89b-42d3-a456-426614174012";
    const idCarrera="123e4567-e89b-42d3-a456-426614174013";
    const destino="proyectos/"+id, otro="proyectos/"+idOtro;
    await a.evaluate(async(manifiesto)=>{
      const {hospedador:h}=await import("/pestana.js");
      const enc=new TextEncoder();
      await navigator.locks.request("apkc-studio:/proyecto",async()=>{
        await h.escribir("/proyecto/AndroidManifest.xml",enc.encode(manifiesto));
        await h.escribir("/proyecto/res/raw/fixture.bin",Uint8Array.of(0,255,21,7));
        await h.escribir("/proyecto/res/raw/empty.bin",new Uint8Array(0));
        const raiz=await navigator.storage.getDirectory();
        const legacy=await raiz.getDirectoryHandle("proyecto");
        await legacy.getDirectoryHandle("carpeta-vacia",{create:true});
      });
      await h.arbol();
    },manifiesto);
    const migrar=(pagina,id,fallarEn,carrera=false)=>pagina.evaluate(async({id,fallarEn,carrera})=>{
      const {hospedador:h}=await import("/pestana.js");
      const {crearAlmacenProyectos,crearIdentidadProyecto}=await import("/almacen-proyectos.mjs");
      const {migrarProyectoLegacy}=await import("/migracion-proyectos.mjs");
      const identidad=crearIdentidadProyecto({id,package:"com.ejemplo.app",nombre:"Ejemplo",
        build:{compileSdk:34,minSdk:27,targetSdk:34,runtimeSdk:34}},{ahora:()=>new Date("2026-12-01")});
      const almacen=window.qaAlmacen ||= crearAlmacenProyectos();
      const fs=fallarEn||carrera ? {...h, async escribir(path,bytes){
        if(carrera && path.endsWith("/res/raw/fixture.bin")) await window.qaMutarLegacy();
        if(path.endsWith(fallarEn)) return Promise.resolve({tipo:"error",error:"fallo de escritura simulado"});
        return h.escribir(path,bytes);
      }} : h;
      return navigator.locks.request("apkc-studio:/proyecto",async()=>{
        try{
          const r=await migrarProyectoLegacy({almacen,identidad,fs});
          return {estado:r.estado,huella:r.huella,ficheros:r.ficheros,directorios:r.directorios};
        }catch(e){
          return {codigo:e.codigo,mensaje:e.message,restaurado:e.restaurado};
        }
      });
    },{id,fallarEn,carrera});
    const lectura=(pagina,ruta)=>pagina.evaluate(async ruta=>{
      const partes=ruta.split("/");
      let dir=await navigator.storage.getDirectory();
      try{
        for(const p of partes.slice(0,-1)) dir=await dir.getDirectoryHandle(p);
        const item=await dir.getFileHandle(partes.at(-1));
        return [...new Uint8Array(await (await item.getFile()).arrayBuffer())];
      }catch(e){if(e.name==="NotFoundError")return null;throw e}
    },ruta);
    const dirVacio=(pagina,ruta)=>pagina.evaluate(async ruta=>{
      let dir=await navigator.storage.getDirectory();
      for(const p of ruta.split("/")) dir=await dir.getDirectoryHandle(p);
      return (await dir.entries().next()).done;
    },ruta);

    await b.evaluate(async()=>{const {hospedador:h}=await import("/pestana.js");await h.arbol();});
    const primero = await migrar(b,id);
    assert.equal(primero.estado,"migrado",JSON.stringify(primero));
    assert.equal(primero.ficheros,3);
    assert.equal(await dirVacio(a,destino+"/carpeta-vacia"),true);
    assert.deepEqual(await lectura(a,destino+"/res/raw/fixture.bin"),[0,255,21,7]);
    assert.deepEqual(await lectura(a,destino+"/res/raw/empty.bin"),[]);
    assert.deepEqual(await lectura(a,"proyecto/AndroidManifest.xml"),[...Buffer.from(manifiesto)]);
    console.log("PASS: OPFS real copia archivo binario, archivo y directorio vacíos, sin modificar /proyecto");

    await b.reload();
    await b.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
    const despues = await migrar(b,id);
    assert.equal(despues.estado,"reutilizado",JSON.stringify(despues));
    assert.equal(despues.huella,primero.huella);
    await a.evaluate(async destino=>{
      const {hospedador:h}=await import("/pestana.js");
      await navigator.locks.request("apkc-studio:/proyecto",()=>h.escribir("/"+destino+"/res/raw/fixture.bin",Uint8Array.of(1,2,3)));
    },destino);
    const conflicto=await migrar(b,id);
    assert.equal(conflicto.codigo,"CONFLICTO_DESTINO",JSON.stringify(conflicto));
    assert.deepEqual(await lectura(b,destino+"/res/raw/fixture.bin"),[1,2,3]);
    console.log("PASS: tras recargar se reutiliza la copia idéntica y se preserva el cambio de la otra pestaña");

    const fallo=await migrar(b,idOtro,"fixture.bin");
    assert.equal(fallo.codigo,"MIGRACION_FALLIDA",JSON.stringify(fallo));
    assert.equal(fallo.restaurado,true,JSON.stringify(fallo));
    assert.equal(await lectura(a,otro+"/AndroidManifest.xml"),null);
    assert.deepEqual(await lectura(a,"proyecto/res/raw/fixture.bin"),[0,255,21,7]);
    const reintento=await migrar(b,idOtro);
    assert.equal(reintento.estado,"migrado",JSON.stringify(reintento));
    console.log("PASS: fallo a mitad de copia revierte solo el destino nuevo y permite reintentar");
    await b.exposeFunction("qaMutarLegacy",()=>a.evaluate(async()=>{
      const raiz=await navigator.storage.getDirectory();
      const legacy=await raiz.getDirectoryHandle("proyecto");
      const res=await legacy.getDirectoryHandle("res");
      const raw=await res.getDirectoryHandle("raw");
      const fichero=await raw.getFileHandle("fixture.bin");
      // Cliente OPFS externo, deliberadamente ajeno al protocolo Web Locks del editor.
      const w=await fichero.createWritable();
      await w.write(Uint8Array.of(42,43));
      await w.close();
    }));
    const carrera=await migrar(b,idCarrera,null,true);
    assert.equal(carrera.codigo,"LEGACY_CAMBIO",JSON.stringify(carrera));
    assert.equal(carrera.restaurado,true,JSON.stringify(carrera));
    assert.deepEqual(await lectura(a,"proyecto/res/raw/fixture.bin"),[42,43]);
    assert.equal(await lectura(a,"proyectos/"+idCarrera+"/AndroidManifest.xml"),null);
    assert.equal((await migrar(b,idCarrera)).estado,"migrado");
    assert.deepEqual(await lectura(a,"proyectos/"+idCarrera+"/res/raw/fixture.bin"),[42,43]);
    console.log("PASS: cambio externo en el origen cancela el registro, preserva la edición y reintenta");
  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
