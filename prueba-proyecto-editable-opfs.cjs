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
      await p.waitForFunction(()=>navigator.serviceWorker.controller && !!window.LAUNCHER);
      return p;
    };
    const a=await abrir();
    const b=await abrir();
    const ids = Array.from({length:18},(_,i)=>"abcdefde-abcd-4abc-8abc-"+String(i).padStart(12,"0"));
    const ruta = id => "proyectos/"+id;
    const acceso=(p, archivo, escribir)=>p.evaluate(async({archivo,escribir})=>{
      const partes=archivo.split("/");
      let d=await navigator.storage.getDirectory();
      try {
        for(const nombre of partes.slice(0,-1)) d=await d.getDirectoryHandle(nombre,{create:escribir!==undefined});
        const f=await d.getFileHandle(partes.at(-1),{create:escribir!==undefined});
        if(escribir===undefined) return [...new Uint8Array(await (await f.getFile()).arrayBuffer())];
        const w=await f.createWritable();
        await w.write(Uint8Array.from(escribir)); await w.close();
        return true;
      }catch(e){if(e.name==="NotFoundError")return null;throw e;}
    },{archivo,escribir});
    const texto=async(p,path)=>Buffer.from(await acceso(p,path)).toString("utf8");
    const guardar=(p,path,s)=>acceso(p,path,[...Buffer.from(s)]);
    const preparar=(p,id)=>p.evaluate(async id=>{
      const {hospedador}=await import("./pestana.js");
      const {abrirRegistroCopias,crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
      const registro=await abrirRegistroCopias();
      try {
        const copia=crearCopiaProyectoLegacy({fs:hospedador,registro,generacionActual:()=>"fixture",generarId:()=>id});
        const t=await copia.preparar({nombre:"Copia",build:{minSdk:21,targetSdk:34,compileSdk:34}});
        return (await copia.confirmar(t)).identidad.id;
      } finally { registro.cerrar(); }
    },id);
    const clonar=(p,origen,id,fallo,reemplazarReserva)=>p.evaluate(async({origen,id,fallo,reemplazarReserva})=>{
      const {prepararProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const put=IDBObjectStore.prototype.put, add=IDBObjectStore.prototype.add;
      const writable=FileSystemFileHandle.prototype.createWritable;
      const getFile=FileSystemDirectoryHandle.prototype.getFileHandle;
      const inyectar=original=>function(...args){
        const solicitud=original.apply(this,args);
        if(this.transaction.db.name==="apkc-studio-proyectos-editables") solicitud.addEventListener("success",()=>this.transaction.abort());
        return solicitud;
      };
      if(fallo==="confirmar") IDBObjectStore.prototype.put=inyectar(put);
      if(fallo==="reservar") IDBObjectStore.prototype.add=inyectar(add);
      if(fallo==="escribir") FileSystemFileHandle.prototype.createWritable=async function(opciones){
        const w=await writable.call(this,opciones);
        if(this.name!=="AndroidManifest.xml") return w;
        await w.abort();
        throw new DOMException("Fallo de escritura en la prueba","QuotaExceededError");
      };
      if(fallo==="intercalar") {
        let inyectado=false;
        FileSystemDirectoryHandle.prototype.getFileHandle=async function(nombre,opciones){
          const handle=await getFile.call(this,nombre,opciones);
          if(!inyectado && opciones?.create===true && nombre==="AndroidManifest.xml") {
            inyectado=true;
            const stream=await writable.call(handle,{mode:"exclusive"});
            await stream.write(new TextEncoder().encode("archivo externo no sobrescribir"));
            await stream.close();
          }
          return handle;
        };
      }
      try { return await prepararProyectoEditable(origen,{generarId:()=>id,reemplazarReserva}); }
      catch(e){return {error:e.codigo||e.name,...(e.reserva?{reserva:e.reserva}:{})};}
      finally {
        IDBObjectStore.prototype.put=put; IDBObjectStore.prototype.add=add;
        FileSystemFileHandle.prototype.createWritable=writable;
        FileSystemDirectoryHandle.prototype.getFileHandle=getFile;
      }
    },{origen,id,fallo,reemplazarReserva});
    const contextoDe=(p,id)=>p.evaluate(async id=>{
      const {leerContextoProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      return leerContextoProyectoEditable(id);
    },id);
    const xml='<manifest package="com.ejemplo.app"><application/></manifest>';
    const entrada="res/raw/archivo.txt";
    await guardar(a,"proyecto/AndroidManifest.xml",xml);
    await guardar(a,"proyecto/"+entrada,"primera instantánea");
    await guardar(a,"proyecto/build/app.apk","artefacto que no se hereda");
    await acceso(a,"proyecto/res/raw/fixture.bin",[0,255,24,82]);
    await a.evaluate(async()=>{
      const raiz=await navigator.storage.getDirectory(), p=await raiz.getDirectoryHandle("proyecto");
      await p.getDirectoryHandle("carpeta-vacia",{create:true});
    });
    assert.equal(await preparar(a,ids[0]),ids[0]);
    await guardar(a,"proyecto/"+entrada,"segunda instantánea");
    assert.equal(await preparar(b,ids[1]),ids[1]);
    await guardar(a,"proyecto/"+entrada,"proyecto activo");
    assert.deepEqual(await clonar(a,ids[0],ids[0]),{error:"EDITABLE_INVALIDO"});
    assert.deepEqual(await clonar(a,ids[0],ids[2],"reservar"),{error:"AbortError"});
    assert.equal(await acceso(b,ruta(ids[2])+"/AndroidManifest.xml"),null);
    const [a1,a2]=await Promise.all([clonar(a,ids[0],ids[2]),clonar(b,ids[0],ids[3])]);
    assert.deepEqual(a1,a2);
    const idA=a1.identidad.id;
    assert.ok([ids[2],ids[3]].includes(idA));
    assert.deepEqual(await contextoDe(b,idA),a1);
    assert.equal(await contextoDe(a,ids[0]),null);
    assert.equal(await acceso(a,ruta(idA)+"/build/app.apk"),null);
    assert.deepEqual(await acceso(a,ruta(idA)+"/res/raw/fixture.bin"),[0,255,24,82]);
    assert.equal(await a.evaluate(async id=>{
      const opfs=await navigator.storage.getDirectory(), p=await opfs.getDirectoryHandle("proyectos");
      const carpeta=await (await p.getDirectoryHandle(id)).getDirectoryHandle("carpeta-vacia");
      return (await carpeta.entries().next()).done;
    },idA),true);
    await guardar(a,ruta(idA)+"/"+entrada,"edición independiente");
    assert.deepEqual(await clonar(b,ids[0],ids[4]),a1);
    assert.equal(await texto(a,ruta(idA)+"/"+entrada),"edición independiente");
    assert.equal(await texto(b,ruta(ids[0])+"/"+entrada),"primera instantánea");
    assert.equal(await texto(b,"proyecto/"+entrada),"proyecto activo");
    console.log("PASS: una misma copia solo crea un proyecto editable; la edición no cambia la instantánea ni /proyecto");

    await guardar(b,ruta(ids[5])+"/"+entrada,"destino ajeno");
    assert.deepEqual(await clonar(a,ids[1],ids[5]),{error:"EDITABLE_OCUPADO"});
    assert.equal(await texto(b,ruta(ids[5])+"/"+entrada),"destino ajeno");
    assert.deepEqual(await clonar(b,ids[1],ids[6],"confirmar"),{error:"AbortError",reserva:ids[6]});
    assert.equal(await contextoDe(a,ids[6]),null);
    assert.equal(await texto(a,ruta(ids[6])+"/"+entrada),"segunda instantánea");
    await b.reload();
    const b1=await clonar(b,ids[1],ids[7]);
    assert.equal(b1.identidad.id,ids[6]);
    assert.deepEqual(await contextoDe(a,ids[6]),b1);
    assert.equal(await texto(a,ruta(ids[1])+"/"+entrada),"segunda instantánea");
    for(const k of ["candado","generacion","documento","ajustesSdk","ultimaApk","ultimaApkMeta"]){
      assert.notEqual(a1[k],b1[k],k);
    }
    for(const k of ["raiz","llavesPrivadas"]) assert.notEqual(a1.rutas[k],b1.rutas[k],k);
    for(const k of ["sdkCompartido","dependenciasCompartidas","apksCompartidas"]) assert.equal(a1.rutas[k],b1.rutas[k],k);
    assert.equal(await contextoDe(a,"../proyecto"),null);
    assert.deepEqual(await clonar(a,ids[8],ids[7]),{error:"COPIA_NO_REGISTRADA"});
    console.log("PASS: fallo real de confirmación sigue pendiente, se retoma tras recargar; aislamiento de raíces, llaves y APK");
    await guardar(a,"proyecto/"+entrada,"tercera instantánea");
    assert.equal(await preparar(a,ids[9]),ids[9]);
    assert.deepEqual(await clonar(a,ids[9],ids[10],"confirmar"),{error:"AbortError",reserva:ids[10]});
    await guardar(b,ruta(ids[10])+"/"+entrada,"cambio externo en destino pendiente");
    assert.deepEqual(await clonar(b,ids[9],ids[11]),{error:"EDITABLE_CONFLICTO",reserva:ids[10]});
    assert.equal(await contextoDe(a,ids[10]),null);
    assert.equal(await texto(a,ruta(ids[10])+"/"+entrada),"cambio externo en destino pendiente");
    assert.equal(await texto(a,ruta(ids[9])+"/"+entrada),"tercera instantánea");
    console.log("PASS: una preparación pendiente con cambios externos no se monta ni se sobrescribe");

    await guardar(a,"proyecto/"+entrada,"cuarta instantánea");
    assert.equal(await preparar(a,ids[11]),ids[11]);
    assert.deepEqual(await clonar(a,ids[11],ids[12],"escribir"),{error:"QuotaExceededError",reserva:ids[12]});
    assert.deepEqual(await acceso(a,ruta(ids[12])+"/AndroidManifest.xml"),[]);
    assert.deepEqual(await clonar(b,ids[11],ids[13]),{error:"EDITABLE_CONFLICTO",reserva:ids[12]});
    assert.deepEqual(await clonar(b,ids[11],ids[13],undefined,ids[14]),{error:"EDITABLE_RESERVA_CAMBIO"});
    assert.equal(await contextoDe(a,ids[12]),null);
    const recuperado=await clonar(b,ids[11],ids[13],undefined,ids[12]);
    assert.equal(recuperado.identidad.id,ids[13]);
    assert.equal(await texto(a,ruta(ids[13])+"/"+entrada),"cuarta instantánea");
    assert.deepEqual(await acceso(a,ruta(ids[12])+"/AndroidManifest.xml"),[]);
    assert.equal(await contextoDe(a,ids[12]),null);
    assert.deepEqual(await clonar(a,ids[11],ids[14],undefined,ids[12]),{error:"EDITABLE_RESERVA_CAMBIO"});
    assert.deepEqual(await contextoDe(a,ids[13]),recuperado);
    console.log("PASS: una escritura OPFS abortada se recupera solo con autorización explícita y en un destino nuevo");

    await guardar(a,"proyecto/"+entrada,"quinta instantánea");
    assert.equal(await preparar(a,ids[15]),ids[15]);
    assert.deepEqual(await clonar(a,ids[15],ids[16],"intercalar"),
      {error:"EDITABLE_CONFLICTO",reserva:ids[16]});
    assert.equal(await texto(a,ruta(ids[16])+"/AndroidManifest.xml"),"archivo externo no sobrescribir");
    assert.equal(await contextoDe(a,ids[16]),null);
    console.log("PASS: un archivo no cooperativo creado entre stat y create se conserva sin sobrescritura");

    const duplicado=await b.evaluate(async origen=>{
      const proto=FileSystemDirectoryHandle.prototype, original=proto.getDirectoryHandle;
      let destino=null, inyectado=false;
      proto.getDirectoryHandle=async function(nombre,opciones){
        const h=await original.call(this,nombre,opciones);
        if(!inyectado && this.name==="proyectos" && opciones?.create===true){
          inyectado=true;destino=nombre;
          const archivo=await h.getFileHandle("AndroidManifest.xml",{create:true});
          const w=await archivo.createWritable({mode:"exclusive"});
          await w.write(new TextEncoder().encode("archivo externo durante duplicar"));
          await w.close();
        }
        return h;
      };
      try{
        const {duplicarProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
        try { await duplicarProyectoEditable(origen,{nombre:"Duplicado con colisión"}); return {error:"no-fallo",destino}; }
        catch(e){ return {error:e.codigo||e.name,reserva:e.reserva??null,destino}; }
      }finally{proto.getDirectoryHandle=original;}
    },idA);
    assert.equal(duplicado.error,"EDITABLE_CONFLICTO");
    assert.equal(duplicado.reserva,duplicado.destino);
    assert.equal(await texto(a,ruta(duplicado.destino)+"/AndroidManifest.xml"),"archivo externo durante duplicar");
    assert.equal(await contextoDe(a,duplicado.destino),null);
    const visibles=await a.evaluate(async()=>
      (await import("./proyecto-editable-opfs.mjs")).listarProyectosEditables());
    assert.equal(visibles.some(x=>x.id===duplicado.destino),false);
    assert.equal(await texto(a,ruta(idA)+"/"+entrada),"edición independiente");
    await a.reload();
    await a.waitForFunction(()=>navigator.serviceWorker.controller && !!window.LAUNCHER);
    const visiblesTrasReload=await a.evaluate(async()=>
      (await import("./proyecto-editable-opfs.mjs")).listarProyectosEditables());
    assert.equal(visiblesTrasReload.some(x=>x.id===duplicado.destino),false);
    assert.equal(await texto(a,ruta(duplicado.destino)+"/AndroidManifest.xml"),"archivo externo durante duplicar");
    assert.equal(await texto(a,ruta(idA)+"/"+entrada),"edición independiente");
    console.log("PASS: duplicación pública conserva el destino concurrente; la reserva fallida no se lista ni altera el original");
  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
