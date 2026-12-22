const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
(async()=>{
  const dist=await realpath(process.argv[2]),prefix="/apkc-studio/",sha=b=>createHash("sha256").update(b).digest("hex");
  const {zipDelArbol}=await import("./proyecto.js");
  const jar=Buffer.from(zipDelArbol([["META-INF/MANIFEST.MF",Buffer.from("Manifest-Version: 1.0\n\n")]]));
  const aar=Buffer.from(zipDelArbol([["classes.jar",jar],["res/values/fixture.xml",Buffer.from("<resources/>")]]));
  const alterado=Buffer.from(jar);alterado[10]^=1;
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
  const server=createServer(async(req,res)=>{
    const rel=new URL(req.url,"http://localhost").pathname;
    const path=resolve(dist,rel.slice(prefix.length)||"index.html");
    if(!rel.startsWith(prefix)||!path.startsWith(dist+sep))return res.writeHead(404).end();
    try{const b=await readFile(path);res.writeHead(200,{"Content-Type":mime[extname(path)]||"application/octet-stream",
      "Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(b);}
    catch{res.writeHead(404).end();}
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const tactil=!!process.env.APKC_PRUEBA_TACTIL;
    const context=await browser.newContext(tactil?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
    const url="http://127.0.0.1:"+server.address().port+prefix,externas=[],errores=[];
    await context.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
    const a=await context.newPage();await a.goto(url);await a.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
    const id=await a.evaluate(async()=>{
      const m=await import("./proyecto-editable-opfs.mjs");
      return (await m.crearProyectoEditablePlantilla({nombre:"Revisión lock",paquete:"com.example.lock",plantilla:"hola",api:34})).identidad.id;
    });
    await context.setOffline(true);
    const tree=async()=>new Map((await a.evaluate(async id=>(await (await import("./proyecto-editable-opfs.mjs")).capturarFuentesGuardadas(id)).entradas.map(([r,b])=>[r,[...b]]),id)).map(([r,b])=>[r,Buffer.from(b)]));
    const escribir=(ruta,bytes)=>a.evaluate(async({id,ruta,b})=>{
      await navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
        let d=await (await (await navigator.storage.getDirectory()).getDirectoryHandle("proyectos")).getDirectoryHandle(id);
        const partes=ruta.split("/");for(const p of partes.slice(0,-1))d=await d.getDirectoryHandle(p,{create:true});
        const w=await (await d.getFileHandle(partes.at(-1),{create:true})).createWritable();await w.write(Uint8Array.from(b));await w.close();
      });
    },{id,ruta,b:[...bytes]});
    const abrir=async nombre=>{
      const p=await context.newPage();p.on("pageerror",e=>errores.push(e.message));
      await p.goto(url+nombre+"#"+id);
      return p;
    };
    const p=await abrir("dependencias-copia.html");
    const tap=(p,id)=>tactil?p.locator("#"+id).tap():p.locator("#"+id).click();
    await p.waitForFunction(()=>!document.getElementById("crear-lock").disabled);
    await tap(p,"crear-lock");await p.getByText(/Lock guardado en este proyecto/).waitFor();
    const lockInicial=(await tree()).get("deps.lock.json"), inicial=JSON.parse(lockInicial);
    inicial.nota="marca-A";
    const lockViejo=Buffer.from(JSON.stringify(inicial,null,2)+"\n");await escribir("deps.lock.json",lockViejo);
    // Open a real DocumentStore before the dependency view modifies the lock.
    const editor=await abrir("editor-copia.html");await editor.locator("#texto").waitFor({state:"visible"});
    await editor.locator("#archivos").selectOption("deps.lock.json");
    await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    assert.equal(await editor.locator("#texto").inputValue(),lockViejo.toString());
    // Activate verified declared sources; JAR digest equals file, AAR embeds distinct components.
    const fuentes=[["lib.jar","jar",jar],["lib.aar","aar",aar]].map(([nombre,extension,bytes])=>{
      const fichero="deps/com/example/lib/1.0/"+nombre;
      return {nombre,bytes:[...bytes],catalogo:{coordenada:"com.example:lib:1.0",fuente:url+fichero,licencia:"CC0-1.0",
        artefacto:{fichero,extension,bytes:bytes.length,sha256:sha(bytes)}}};
    });
    // Names must be distinct (AAR classes.jar maps to basename), use otra.aar.
    fuentes[1].nombre="otra.aar";fuentes[1].catalogo.artefacto.fichero=fuentes[1].catalogo.artefacto.fichero.replace("lib.aar","otra.aar");
    fuentes[1].catalogo.fuente=url+fuentes[1].catalogo.artefacto.fichero;
    await a.evaluate(async({id,fuentes})=>{
      const m=await import("./proyecto-editable-opfs.mjs"),{planificarActivacionDependencias}=await import("./plan-activacion-dependencias.mjs");
      const plan=await planificarActivacionDependencias(await m.capturarFuentesGuardadas(id),fuentes.map(f=>({...f,bytes:Uint8Array.from(f.bytes)})));
      await m.activarDependenciasCopia(id,plan);
    },{id,fuentes});
    let estado=await tree();assert.deepEqual(estado.get("deps.lock.json"),lockViejo);
    const legado=JSON.parse(estado.get("deps.importado.json"));
    assert.equal(legado.artefactos.find(f=>f.ruta==="jar/lib.jar").catalogo.relacion,"identico");
    assert.equal(legado.artefactos.find(f=>f.ruta==="jar/otra.jar").catalogo.relacion,"componente");
    assert.equal(legado.artefactos.find(f=>f.ruta==="jar/otra.jar").sha256,sha(jar));
    assert.equal(legado.artefactos.find(f=>f.ruta==="jar/otra.jar").catalogo.artefacto.sha256,sha(aar));
    await tap(p,"actualizar");await p.waitForFunction(()=>!document.querySelector("#revisar-lock").disabled);
    const q=await abrir("dependencias-copia.html");await q.waitForFunction(()=>!document.querySelector("#revisar-lock").disabled);
    await tap(p,"revisar-lock");await p.locator("#revision-lock").waitFor({state:"visible"});
    assert.match(await p.locator("#cambios-revision-lock").innerText(),/com.example:lib:1.0/);
    await tap(p,"cancelar-revision-lock");assert.deepEqual((await tree()).get("deps.lock.json"),lockViejo);
    const [propuestaDescarga]=await Promise.all([p.waitForEvent("download"),tap(p,"exportar-lock")]);
    const bytesPropuesta=await readFile(await propuestaDescarga.path());
    const exportada=JSON.parse(bytesPropuesta);
    assert.equal(exportada.archivos.find(f=>f.ruta==="jar/lib.jar").catalogo.artefacto.sha256,sha(jar));
    assert.deepEqual((await tree()).get("deps.lock.json"),lockViejo);
    await tap(p,"revisar-lock");await tap(q,"revisar-lock");
    await tap(p,"confirmar-revision-lock");await p.getByText(/Lock actualizado tras verificar/).waitFor();
    estado=await tree();const lock1=estado.get("deps.lock.json"),d1=JSON.parse(lock1);
    assert.equal(d1.nota,"marca-A");assert.equal(d1.archivos.find(f=>f.ruta==="jar/lib.jar").catalogo.relacion,"identico");
    assert.equal(d1.archivos.find(f=>f.ruta==="jar/otra.jar").catalogo.artefacto.sha256,sha(aar));
    await editor.waitForFunction(s=>document.querySelector("#texto").value===s,lock1.toString());
    assert.equal(await editor.locator("#guardar").isDisabled(),true);
    await tap(q,"confirmar-revision-lock");await q.getByText(/El lock guardado cambió/).waitFor();
    assert.deepEqual((await tree()).get("deps.lock.json"),lock1);
    // Same-size source change invalidates provenance. Overlapping dirty lock
    // draft in the editor remains, with conflict rather than being replaced.
    await escribir("jar/lib.jar",alterado);
    await tap(p,"actualizar");await p.waitForFunction(()=>!document.querySelector("#revisar-lock").disabled);
    const draft=lock1.toString().replace(sha(jar),"a".repeat(64));
    await editor.locator("#texto").fill(draft);
    await tap(p,"revisar-lock");assert.match(await p.locator("#cambios-revision-lock").innerText(),/jar\/lib.jar · bytes/);
    await tap(p,"confirmar-revision-lock");await p.getByText(/Lock actualizado tras verificar/).waitFor();
    await editor.getByText(/Otra pestaña cambió este archivo/).waitFor();
    assert.equal(await editor.locator("#texto").inputValue(),draft);
    assert.equal(await editor.locator("#guardar").isDisabled(),true);
    estado=await tree();const lock2=estado.get("deps.lock.json"),d2=JSON.parse(lock2);
    const mod=d2.archivos.find(f=>f.ruta==="jar/lib.jar");
    assert.equal(mod.sha256,sha(alterado));assert.equal(mod.coordenada,null);assert.equal(mod.catalogo,undefined);
    const zip=await a.evaluate(async id=>{
      const {exportarCopiaGuardada}=await import("./exportar-copia-opfs.mjs");
      const {leerProyectoZip}=await import("./zip-fuentes.mjs");
      const z=await exportarCopiaGuardada(id);
      return (await leerProyectoZip(new Blob([z.bytes]),34)).entradas.map(([r,b])=>[r,[...b]]);
    },id);
    const ex=new Map(zip.map(([r,b])=>[r,Buffer.from(b)]));
    assert.deepEqual(ex.get("deps.lock.json"),lock2);
    assert.deepEqual(ex.get("deps.importado.json"),estado.get("deps.importado.json"));
    // Preview becomes obsolete even when old lock is replaced with same-size
    // valid JSON. Then a corrupt lock cannot be updated at all.
    await escribir("jar/tercero.jar",jar);await tap(p,"actualizar");
    await p.waitForFunction(()=>!document.querySelector("#revisar-lock").disabled);await tap(p,"revisar-lock");
    await escribir("jar/tercero.jar",alterado);
    await tap(p,"confirmar-revision-lock");await p.getByText(/Las dependencias cambiaron/).waitFor();
    assert.deepEqual((await tree()).get("deps.lock.json"),lock2);
    await p.waitForFunction(()=>!document.querySelector("#revisar-lock").disabled);
    await tap(p,"revisar-lock");
    const mismo=Buffer.from(lock2.toString().replace("marca-A","marca-B"));
    assert.equal(mismo.length,lock2.length);await escribir("deps.lock.json",mismo);
    await tap(p,"confirmar-revision-lock");await p.getByText(/El lock guardado cambió/).waitFor();
    assert.deepEqual((await tree()).get("deps.lock.json"),mismo);
    await escribir("deps.lock.json",Buffer.from("JSON inválido"));await tap(p,"actualizar");
    await p.getByText(/El lock guardado no coincide o no es válido/).waitFor();
    assert(await p.locator("#revisar-lock").isDisabled());
    assert.deepEqual((await tree()).get("deps.lock.json"),Buffer.from("JSON inválido"));
    const rechazada=await a.evaluate(async({id,propuesta,hash})=>{
      const {actualizarLockDependenciasCopia}=await import("./proyecto-editable-opfs.mjs");
      try{await actualizarLockDependenciasCopia(id,Uint8Array.from(propuesta),hash);return null;}
      catch(e){return e.message;}
    },{id,propuesta:[...bytesPropuesta],hash:sha(Buffer.from("JSON inválido"))});
    assert.match(rechazada,/no es válido/);
    assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
    console.log("PASS: metadata JAR/AAR, lock explícito, cancelación, stale dos ventanas, same-size, DocumentStore limpio y conflicto dirty, ZIP exacto y lock corrupto no reemplazado");
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
