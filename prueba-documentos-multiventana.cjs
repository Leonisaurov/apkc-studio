const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { resolve } = require("node:path");
const origen = process.argv[2];
const modulos = new Set(["documentos-adaptador.mjs","documentos-proyecto.mjs","historial.js","fusion.js"]);
const html = `<!doctype html><script type="module">
import { crearAdaptadorDocumentos } from "/documentos-adaptador.mjs";
import { nombreBloqueoDocumento } from "/documentos-proyecto.mjs";
const ruta = "/proyecto/A.java";
const proyectoId = "fixture-nativo";
if (!navigator.locks || !globalThis.BroadcastChannel) throw Error("Faltan APIs nativas de coordinación");
const raiz = await navigator.storage.getDirectory();
const leer = async nombre => {
  try { return new Uint8Array(await (await (await raiz.getFileHandle(nombre)).getFile()).arrayBuffer()); }
  catch (error) { if (error.name === "NotFoundError") return null; throw error; }
};
const escribir = async (nombre, bytes) => {
  const archivo = await (await raiz.getFileHandle(nombre,{create:true})).createWritable();
  await archivo.write(bytes);
  await archivo.close();
};
const enc = new TextEncoder(), dec = new TextDecoder("utf-8",{ignoreBOM:true});
const errores = [];
const adaptador=crearAdaptadorDocumentos({proyectoId,
  fs:{
    refrescar:()=>({tipo:"refrescado"}),
    leer:async()=>({tipo:"contenido",bytes:await leer("A.java")}),
    escribir:async(_,bytes)=>{await escribir("A.java",bytes);return {tipo:"montado"};},
  },
  revisiones:{
    leer:async()=>{const bytes=await leer("A.rev");return bytes?dec.decode(bytes):null;},
    guardar:async(_,revision)=>escribir("A.rev",enc.encode(revision)),
  },
  debounceMs:60000,
  alError:e=>errores.push(e.message),
});
Object.assign(window,{adaptador,ruta,errores,
  inicializar:()=>escribir("A.java",enc.encode("class A {}\\n")),
  copiar:async()=>dec.decode(await leer("A.java")),
  abrir:async()=>adaptador.abrir(await adaptador.leerDocumento(ruta)),
  cambiar:texto=>adaptador.cambiarTexto(ruta,texto),
  estado:()=>adaptador.estado(ruta),
  tomarCandado:()=>{const espera=Promise.withResolvers(), adquirido=Promise.withResolvers();
    window.liberar=espera.resolve;
    void navigator.locks.request(nombreBloqueoDocumento(proyectoId,ruta),async()=>{adquirido.resolve();await espera.promise;});
    return adquirido.promise;
  },
});
</script>`;
const servidor=createServer((req,res)=>{
  const archivo=req.url?.slice(1);
  if(req.url==="/"){res.setHeader("Content-Type","text/html");return res.end(html);}
  if(!modulos.has(archivo))return res.writeHead(404).end();
  res.setHeader("Content-Type","text/javascript");res.end(readFileSync(resolve(origen,archivo)));
});
(async()=>{
  await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
    const contexto=await browser.newContext();
    const a=await contexto.newPage(),b=await contexto.newPage(), errores=[];
    for(const p of [a,b]){
      p.on("pageerror", error=>{errores.push(error.message); console.error(error.message);});
      p.setDefaultTimeout(7000);
      await p.goto("http://127.0.0.1:"+servidor.address().port);
      await p.waitForFunction(()=>!!window.adaptador,undefined,{timeout:8000});
    }
    await a.bringToFront();
    await a.evaluate(()=>inicializar());
    await a.evaluate(()=>abrir());await b.evaluate(()=>abrir());
    await a.evaluate(()=>tomarCandado());
    await b.evaluate(()=>{window.estadoGuardar="pendiente";cambiar("class A { int n; }\n");void adaptador.guardar(ruta).then(r=>window.estadoGuardar=r);});
    // Wait for a request from the other tab in the real lock queue.
    await a.waitForFunction(async()=>(await navigator.locks.query()).pending.length>0);
    assert.equal(await a.evaluate(()=>copiar()),"class A {}\n");
    await a.evaluate(()=>liberar());
    await b.waitForFunction(()=>window.estadoGuardar!=="pendiente");
    const guardado=await b.evaluate(()=>window.estadoGuardar); assert.equal(guardado.ok,true,JSON.stringify(guardado));
    await a.waitForFunction(()=>estado()?.texto==="class A { int n; }\n");
    assert.equal(await a.evaluate(()=>copiar()),"class A { int n; }\n");
    await a.reload();
    await a.waitForFunction(()=>!!window.adaptador);
    await a.evaluate(()=>abrir());
    assert.equal(await a.evaluate(()=>estado().texto),"class A { int n; }\n");
    const remoto="class A { int a; }\n", local="class A { int b; }\n";
    await b.evaluate(t=>cambiar(t),local);
    await a.evaluate(t=>cambiar(t),remoto);
    assert.equal((await a.evaluate(()=>adaptador.guardar(ruta))).ok,true);
    await b.waitForFunction(()=>adaptador.estadoAutoguardado(ruta).estado==="conflicto");
    const conflicto=await b.evaluate(async()=>(await adaptador.vaciarAutoguardado()).find(x=>x.estado==="conflicto"));
    assert.equal(conflicto.remoto.texto,remoto);
    assert.equal((await b.evaluate(()=>adaptador.guardar(ruta))).estado,"conflicto");
    assert.equal(await a.evaluate(()=>copiar()),remoto);
    const revision=conflicto.remoto.revision;
    const resultado=await b.evaluate(({texto,revision})=>adaptador.resolverConflicto(ruta,texto,revision),{texto:local,revision});
    assert.equal(resultado.ok,true,JSON.stringify(resultado));
    assert.equal((await b.evaluate(()=>adaptador.guardar(ruta))).ok,true);
    await a.waitForFunction(t=>estado().texto===t,local);
    assert.equal(await a.evaluate(()=>copiar()),local);
    assert.deepEqual(await a.evaluate(()=>window.errores),[]);
    assert.deepEqual(await b.evaluate(()=>window.errores),[]);
    assert.deepEqual(errores,[]);
    console.log("PASS: OPFS: cola, recarga, conflicto y resolución explícita en dos pestañas reales");
  } finally {await browser?.close();await new Promise(r=>servidor.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
