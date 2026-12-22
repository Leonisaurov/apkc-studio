// Real OPFS/Web Locks, exact same synthetic source dataset used by A5.6.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {extname,resolve,sep}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
  const {crearDataset,cuantiles,CONSULTA_BENCH}=await import("./prueba-benchmark-a56/benchmark-editor-fixture.mjs");
  const d=crearDataset("medio"),dist=await realpath(process.argv[2]),prefijo="/apkc-studio/";
  const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".xml":"application/xml",
    ".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
  const servidor=createServer(async(req,res)=>{
    const r=new URL(req.url,"http://127.0.0.1").pathname;
    if(!r.startsWith(prefijo))return res.writeHead(404).end();
    const p=resolve(dist,r.slice(prefijo.length)||"index.html");
    if(!p.startsWith(dist+sep))return res.writeHead(404).end();
    try{
      const bytes=await readFile(p);
      res.writeHead(200,{"Content-Type":mime[extname(p)]||"application/octet-stream",
        "Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(bytes);
    }catch{res.writeHead(404).end();}
  });
  await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
  let navegador;
  try{
    navegador=await chromium.launch({executablePath:process.env.CHROME});
    const contexto=await navegador.newContext(process.env.APKC_PRUEBA_TACTIL?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
    const url="http://127.0.0.1:"+servidor.address().port+prefijo;
    await contexto.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
    const inicio=await contexto.newPage();
    await inicio.goto(url);await inicio.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
    await inicio.getByText("Aquí aparecerán los proyectos que crees, importes o prepares para editar.",{exact:true}).waitFor();
    const id=await inicio.evaluate(async archivos=>{
      const root=await navigator.storage.getDirectory();
      window.escribirFixture=async(r,v)=>{
        const partes=r.split("/");let dir=root;
        for(const x of partes.slice(0,-1))dir=await dir.getDirectoryHandle(x,{create:true});
        const w=await (await dir.getFileHandle(partes.at(-1),{create:true})).createWritable();
        await w.write(v);await w.close();
      };
      for(const [r,s] of Object.entries(archivos))await window.escribirFixture("proyecto/"+r,s);
      const {hospedador}=await import("./pestana.js");
      const {abrirRegistroCopias,crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
      const {prepararProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const registro=await abrirRegistroCopias();
      try{
        const copia=crearCopiaProyectoLegacy({fs:hospedador,registro,generacionActual:()=>"benchmark"});
        const t=await copia.preparar({nombre:"Fixture lectura",build:{minSdk:21,targetSdk:34,compileSdk:34}});
        return (await prepararProyectoEditable((await copia.confirmar(t)).identidad.id)).identidad.id;
      }finally{registro.cerrar();}
    },d.archivos);
    const p=await contexto.newPage();await p.goto(url+"editor-copia.html#"+id);
    await p.locator("#texto").waitFor({state:"visible"});
    await contexto.setOffline(true);
    const comparacion=await p.evaluate(async id=>{
      const {abrirArchivosEditables}=await import("./editor-copia-opfs.mjs");
      const {buscarTextoGuardado}=await import("./busqueda-texto-copia.mjs");
      const {crearIndiceTextoCopia}=await import("./indice-texto-copia.mjs");
      const a=await abrirArchivosEditables(id);window.benchArchivos=a;
      const entradas=rs=>rs.map(rel=>({rel,ruta:a.ruta(rel)}));
      const serial=r=>({...r,originales:[...r.originales]});
      const ia=crearIndiceTextoCopia(a.contexto.rutas.raiz), ib=crearIndiceTextoCopia(a.contexto.rutas.raiz);
      window.buscarAnterior=async(q,signal)=>{
        const rs=await a.listarActual();
        return serial(await buscarTextoGuardado(entradas(rs),q,(r,s)=>navigator.locks.request(a.contexto.candado,{mode:"shared",signal:s},()=>a.fs.leer(r)),signal,ia));
      };
      window.buscarNuevo=async(q,signal)=>serial(await a.conLecturaBusqueda((rs,leer)=>buscarTextoGuardado(entradas(rs),q,leer,signal,ib),signal));
      const consultas=["BENCH_UNICO_ULTIMO_JAVA","BENCH_NO_EXISTE_091","Línea","😀","Método"];
      return Promise.all(consultas.map(async q=>({q,anterior:await window.buscarAnterior(q),nuevo:await window.buscarNuevo(q)})));
    },id);
    for(const {q,anterior,nuevo} of comparacion)assert.deepEqual(nuevo,anterior,q);
    assert.equal(comparacion[0].nuevo.resultados.length,1);
    assert.equal(comparacion[1].nuevo.resultados.length,0);
    assert.equal(comparacion[2].nuevo.limite,true);
    console.log("PASS: 5 consultas exactas, resultados/offsets/CRLF/BOM/originales/límites iguales (98 archivos)");
    if(process.env.APKC_BENCH_LECTURA){
      // Pair previous/new readers in the exact same OPFS instance, alternating
      // order and keeping the warmed indices separate. Compare every result
      // after the timestamps, not just the initial sample.
      const pares=await p.evaluate(async consulta=>{
        const tiempos={anterior:[],nuevo:[]},hacer={anterior:buscarAnterior,nuevo:buscarNuevo};
        for(let i=-3;i<20;i++){
          const r={};
          for(const k of i%2?["anterior","nuevo"]:["nuevo","anterior"]){
            const t=performance.now();r[k]=await hacer[k](consulta);
            const ms=performance.now()-t;if(i>=0)tiempos[k].push(ms);
          }
          if(JSON.stringify(r.anterior)!==JSON.stringify(r.nuevo))throw Error("Resultado distinto en par "+i);
        }
        return tiempos;
      },CONSULTA_BENCH);
      console.log("BENCH-Lectura "+JSON.stringify({perfil:d.estadisticas,tactil:!!process.env.APKC_PRUEBA_TACTIL,
        alcance:"OPFS + locks + índice, misma página, alternado, excluye render y CDP",
        anterior:cuantiles(pares.anterior),nuevo:cuantiles(pares.nuevo)}));
    }

    const rutaA="src/com/benchmark/Clase000.java",rutaB="src/com/benchmark/Clase001.java";
    // Inject reproducible old markers with exclusive project lock.
    const nuevaA=d.archivos[rutaA]+"\n// TAG_ANTES",nuevaB=d.archivos[rutaB]+"\n// TAG_ANTES";
    const lock=await p.evaluate(()=>benchArchivos.contexto.candado);
    await inicio.evaluate(async({id,lock,rutaA,rutaB,nuevaA,nuevaB})=>navigator.locks.request(lock,async()=>{
      await escribirFixture("proyectos/"+id+"/"+rutaA,nuevaA);await escribirFixture("proyectos/"+id+"/"+rutaB,nuevaB);
    }),{id,lock,rutaA,rutaB,nuevaA,nuevaB});
    // Hold the reader open after the first fresh route read. Writer must stay
    // pending until it has read the second route under the same shared lock.
    await p.evaluate(({rutaA,rutaB})=>{
      window.lecturaLista=new Promise(resolve=>window.primerLeido=resolve);
      const continuar=new Promise(resolve=>window.seguirLectura=resolve);
      window.lecturaAtomic=benchArchivos.conLecturaBusqueda(async(rs,leer)=>{
        const a=benchArchivos.ruta(rutaA),b=benchArchivos.ruta(rutaB);
        const x=new TextDecoder().decode((await leer(a)).bytes);
        window.primerLeido();
        await continuar;
        return [x,new TextDecoder().decode((await leer(b)).bytes)];
      });
      window.lecturaAtomic.catch(()=>{});
    },{rutaA,rutaB});
    await p.evaluate(()=>lecturaLista);
    await inicio.evaluate(({id,lock,rutaA,rutaB,nuevaA,nuevaB})=>{
      window.escrituraAtomic=navigator.locks.request(lock,async()=>{
        await escribirFixture("proyectos/"+id+"/"+rutaA,nuevaA.replace("TAG_ANTES","TAG_NUEVO"));
        await escribirFixture("proyectos/"+id+"/"+rutaB,nuevaB.replace("TAG_ANTES","TAG_NUEVO"));
      });
    },{id,lock,rutaA,rutaB,nuevaA,nuevaB});
    await p.waitForFunction(async lock=>(await navigator.locks.query()).pending.some(x=>x.name===lock&&x.mode==="exclusive"),lock);
    const ambas=await p.evaluate(async()=>{window.seguirLectura();return lecturaAtomic;});
    assert.ok(ambas.every(s=>s.endsWith("TAG_ANTES")));
    await inicio.evaluate(()=>escrituraAtomic);
    const resultado=await p.evaluate(()=>buscarNuevo("TAG_NUEVO"));
    assert.deepEqual(resultado.resultados.map(r=>r.rel),[rutaA,rutaB]);
    assert.equal((await p.evaluate(()=>buscarNuevo("TAG_ANTES"))).resultados.length,0);
    console.log("PASS: escritor exclusivo espera al lector; búsqueda coherente y cambio mismo tamaño visible");
    // Cancel queued shared lock; callback must never execute, no lingering lock.
    await inicio.evaluate(lock=>{
      const listo=new Promise(resolve=>window.exclusivoListo=resolve);
      const seguir=new Promise(resolve=>window.liberarExclusivo=resolve);
      window.exclusivo=navigator.locks.request(lock,async()=>{exclusivoListo();await seguir;});
      window.esperaExclusivo=listo;
    },lock);
    await inicio.evaluate(()=>esperaExclusivo);
    await p.evaluate(()=>{
      window.abortBusqueda=new AbortController();
      window.callbackEjecutada=false;
      window.esperaBusqueda=benchArchivos.conLecturaBusqueda(()=>{window.callbackEjecutada=true;},abortBusqueda.signal)
        .then(()=>null,e=>e.name);
    });
    await p.waitForFunction(async lock=>(await navigator.locks.query()).pending.some(x=>x.name===lock&&x.mode==="shared"),lock);
    const cancelacion=await p.evaluate(async()=>{abortBusqueda.abort();return {error:await esperaBusqueda,callback:callbackEjecutada};});
    assert.deepEqual(cancelacion,{error:"AbortError",callback:false});
    await inicio.evaluate(async()=>{liberarExclusivo();await exclusivo;});
    assert.equal((await p.evaluate(()=>buscarNuevo("TAG_NUEVO"))).resultados.length,2);
    console.log("PASS: cancelación de lock en cola, sin ejecutar lectura; siguiente consulta funciona");
  }finally{
    await navegador?.close();await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
