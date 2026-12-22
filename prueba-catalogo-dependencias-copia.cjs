const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {createHash}=require("node:crypto");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");

(async()=>{
  const dist=await realpath(process.argv[2]),prefix="/apkc-studio/";
  const {zipDelArbol}=await import("./proyecto.js");
  const sha=b=>createHash("sha256").update(b).digest("hex");
  // Inert real ZIP/JAR, no executable classes; only tests byte identity.
  const jar=Buffer.from(zipDelArbol([["META-INF/MANIFEST.MF",Buffer.from("Manifest-Version: 1.0\n\n")]]));
  const alterado=Buffer.from(jar);alterado[10]^=1;
  const pom=Buffer.from("<project><modelVersion>4.0.0</modelVersion></project>");
  const crear=(artefacto,extension,bytes,nombre=artefacto+"."+extension)=>({
    coordenada:"com.example:"+artefacto+":1.0",grupo:"com.example",artefacto,version:"1.0",
    extension,fichero:"deps/com/example/"+artefacto+"/1.0/"+nombre,
    bytes:bytes.length,sha256:sha(bytes),licencia:"CC0-1.0",licencia_url:"https://externo.invalid/license",
    proveedor:"Proveedor sintético",descripcion:"Álgebra <img src=https://externo.invalid/image>",
    fecha:"2026-12-22",
  });
  const cached=crear("cached","jar",jar),online=crear("online","jar",jar),bad=crear("alterado","jar",jar),descriptor=crear("descriptor","pom",pom);
  const entradas=[cached,online,bad,descriptor];
  const artefactos=new Map([[cached.fichero,jar],[online.fichero,jar],[bad.fichero,alterado],[descriptor.fichero,pom]]);
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
  let modo="falta";const consultas=[],externas=[],errores=[];
  const server=createServer(async(req,res)=>{
    const pathname=new URL(req.url,"http://localhost").pathname;
    if(!pathname.startsWith(prefix))return res.writeHead(404).end();
    const rel=pathname.slice(prefix.length);
    const headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
    if(rel==="deps-index.json"){
      consultas.push(rel);
      if(modo==="falta")return res.writeHead(404,headers).end();
      return res.writeHead(200,{...headers,"Content-Type":"application/json"})
        .end(JSON.stringify({version:1,generado:"2026-12-22",artefactos:entradas}));
    }
    if(artefactos.has(rel)){
      consultas.push(rel);return res.writeHead(200,{...headers,"Content-Type":"application/octet-stream"}).end(artefactos.get(rel));
    }
    const path=resolve(dist,rel||"index.html");
    if(!path.startsWith(dist+sep))return res.writeHead(404).end();
    try{const bytes=await readFile(path);res.writeHead(200,{...headers,"Content-Type":mime[extname(path)]||"application/octet-stream"}).end(bytes);}
    catch{res.writeHead(404).end();}
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const tactil=!!process.env.APKC_PRUEBA_TACTIL;
    const context=await browser.newContext(tactil?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
    const url="http://127.0.0.1:"+server.address().port+prefix;
    await context.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
    const a=await context.newPage();await a.goto(url);await a.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
    const ids=await a.evaluate(async()=>{
      const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
      const crear=async(n,p)=>(await crearProyectoEditablePlantilla({nombre:n,paquete:p,plantilla:"hola",api:34})).identidad.id;
      return [await crear("Catálogo A","com.example.cata"),await crear("Catálogo B","com.example.catb")];
    });
    const tree=async id=>new Map((await a.evaluate(async id=>{
      const {capturarFuentesGuardadas}=await import("./proyecto-editable-opfs.mjs");
      return (await capturarFuentesGuardadas(id)).entradas.map(([r,b])=>[r,[...b]]);
    },id)).map(([r,b])=>[r,Buffer.from(b)]));
    const escribir=(ruta,b,lock)=>a.evaluate(async({ruta,b,lock})=>{
      await navigator.locks.request(lock,async()=>{
        let d=await navigator.storage.getDirectory();
        const partes=ruta.split("/");
        for(const p of partes.slice(0,-1))d=await d.getDirectoryHandle(p,{create:true});
        const w=await (await d.getFileHandle(partes.at(-1),{create:true})).createWritable();
        await w.write(Uint8Array.from(b));await w.close();
      });
    },{ruta,b:[...b],lock});
    const cacheRuta=e=>"deps/"+e.grupo+"/"+e.artefacto+"/"+e.version+"/"+e.fichero.split("/").at(-1);
    await escribir(cacheRuta(cached),jar,"apkc-studio:/proyecto");
    await escribir(cacheRuta(online),alterado,"apkc-studio:/proyecto"); // cache mismo tamaño, digest incorrecto
    await escribir("proyectos/"+ids[0]+"/jar/online.jar",alterado,"apkc-studio:/proyectos/"+ids[0]);
    const cacheAntes=await a.evaluate(async rutas=>{
      const root=await navigator.storage.getDirectory(),out={};
      for(const ruta of rutas){let d=root;const p=ruta.split("/");
        for(const t of p.slice(0,-1))d=await d.getDirectoryHandle(t);
        out[ruta]=[...new Uint8Array(await (await (await d.getFileHandle(p.at(-1))).getFile()).arrayBuffer())];}
      return out;
    },[cacheRuta(cached),cacheRuta(online)]);
    const p=await context.newPage();p.on("pageerror",e=>errores.push(e.message));
    // Remembered consent is a fixture in this isolated origin, never a real
    // grant for the independent workspace; no relay or automatic request.
    await p.addInitScript(()=>{
      if(location.pathname.endsWith("/dependencias-copia.html")){
        localStorage.setItem("apkc-studio/wisp","activo");
        localStorage.setItem("apkc-studio/wisp/general","activo");
      }
    });
    await p.goto(url+"dependencias-copia.html#"+ids[0]);
    await p.waitForFunction(()=>!document.getElementById("consultar-catalogo").disabled);
    const tap=b=>tactil?b.tap():b.click(),click=id=>tap(p.locator("#"+id));
    const consulta=()=>click("consultar-catalogo");
    const estado=p.locator("#estado-catalogo"),archivoEstado=p.locator("#estado-archivo-catalogo");
    assert.deepEqual(consultas,[]);
    assert.match(await p.locator("#politica-conexiones-copia").textContent(),/WISP deshabilitado/);
    assert.match(await p.locator("#politica-conexiones-copia").textContent(),/no usa WISP ni transmite un permiso/);
    assert.equal(await p.locator("#wisp-activar").count(),0);
    await click("crear-lock");
    await p.getByText("Lock guardado en este proyecto. Las dependencias no se modificaron.",{exact:true}).waitFor();
    const antes=await tree(ids[0]),bAntes=await tree(ids[1]);
    await consulta();
    await estado.getByText(/no hay deps-index.json/).waitFor();
    assert.deepEqual(consultas,["deps-index.json"]);
    modo="valido";await consulta();
    await estado.getByText(/4 artefactos declarados/).waitFor();
    assert.deepEqual(consultas,["deps-index.json","deps-index.json"]);
    const buscar=p.locator("#buscar-catalogo");
    const modoBusqueda=p.locator("#modo-catalogo");
    await buscar.fill("algebra sintetico");
    assert.equal(await p.locator("#lista-catalogo button").count(),4);
    await modoBusqueda.selectOption("exacta");await buscar.fill("COM.example:cached:1.0");
    assert.equal(await p.locator("#lista-catalogo button").count(),0);
    const elegir=async e=>{
      await modoBusqueda.selectOption("exacta");await buscar.fill(e.coordenada);
      const b=p.locator("#lista-catalogo button");assert.equal(await b.count(),1);
      await tap(b);await p.locator("#ficha-catalogo").waitFor({state:"visible"});
      assert.match(await p.locator("#descriptor-catalogo").innerText(),new RegExp(e.sha256));
    };
    await elegir(cached);
    assert.match(await p.locator("#descriptor-catalogo").innerText(),/Proveedor sintético/);
    assert.match(await p.locator("#descriptor-catalogo").innerText(),/CC0-1.0/);
    assert.equal(await p.locator("#descriptor-catalogo img").count(),0);
    assert.equal(await p.locator("#preparar-catalogo").isDisabled(),true);
    assert.deepEqual(consultas,["deps-index.json","deps-index.json"]);
    await context.setOffline(true);
    await click("obtener-artefacto-catalogo");
    await archivoEstado.getByText(/caché canónica de OPFS/).waitFor();
    assert.deepEqual(consultas,["deps-index.json","deps-index.json"]);
    assert.deepEqual(await tree(ids[0]),antes);
    await click("preparar-catalogo");
    await p.getByText("Vista previa lista. Nada se ha guardado.",{exact:true}).waitFor();
    assert.match(await p.locator("#procedencia-activacion").innerText(),/com.example:cached:1.0/);
    assert.match(await p.locator("#rutas-activacion").innerText(),/jar\/cached.jar/);
    assert.deepEqual(await tree(ids[0]),antes);
    await click("confirmar-activacion");
    await p.getByText("1 archivo activado. No se reemplazó el lock.",{exact:true}).waitFor();
    const activado=await tree(ids[0]);
    assert.deepEqual(activado.get("jar/cached.jar"),jar);
    assert.deepEqual(activado.get("deps.lock.json"),antes.get("deps.lock.json"));
    const registro=JSON.parse(activado.get("deps.importado.json"));
    const ficha=registro.artefactos.find(x=>x.ruta==="jar/cached.jar");
    assert.equal(ficha.catalogo.coordenada,cached.coordenada);
    assert.equal(ficha.catalogo.licencia,cached.licencia);
    assert.equal(ficha.catalogo.artefacto.sha256,cached.sha256);
    assert.equal(ficha.catalogo.relacion,"identico");
    // Existing byte-identical dependency missing its metadata: explicit
    // metadata-only activation must not rewrite the JAR or lock.
    delete ficha.catalogo;
    await escribir("proyectos/"+ids[0]+"/deps.importado.json",Buffer.from(JSON.stringify(registro)),"apkc-studio:/proyectos/"+ids[0]);
    await p.waitForFunction(()=>!document.querySelector("#preparar-catalogo").disabled);
    await click("preparar-catalogo");
    await p.getByText("Vista previa lista. Nada se ha guardado.",{exact:true}).waitFor();
    assert.match(await p.locator("#resumen-activacion").innerText(),/0 archivos nuevos.*1 fichas de procedencia nuevas/);
    assert.equal(JSON.parse((await tree(ids[0])).get("deps.importado.json")).artefactos.find(f=>f.ruta==="jar/cached.jar").catalogo,undefined);
    await click("confirmar-activacion");
    await p.getByText("Procedencia registrada sin reescribir archivos. No se reemplazó el lock.",{exact:true}).waitFor();
    assert.deepEqual(await tree(ids[0]),activado);
    assert.deepEqual(await tree(ids[1]),bAntes);
    await context.setOffline(false);await elegir(online);
    await click("obtener-artefacto-catalogo");
    await archivoEstado.getByText(/copia de caché no coincidía/).waitFor();
    assert.equal(consultas.at(-1),online.fichero);
    const [descarga]=await Promise.all([p.waitForEvent("download"),click("descargar-artefacto-catalogo")]);
    assert.equal(descarga.suggestedFilename(),"online.jar");assert.deepEqual(await readFile(await descarga.path()),jar);
    await click("preparar-catalogo");
    await p.getByText(/Existe una dependencia con bytes distintos/).waitFor();
    assert.deepEqual(await tree(ids[0]),activado);
    await elegir(bad);await click("obtener-artefacto-catalogo");
    await archivoEstado.getByText(/SHA-256 no coincide/).waitFor();
    assert(await p.locator("#preparar-catalogo").isDisabled());
    assert(await p.locator("#descargar-artefacto-catalogo").isDisabled());
    await elegir(descriptor);await click("obtener-artefacto-catalogo");
    await archivoEstado.getByText(/No es activable/).waitFor();
    assert(await p.locator("#preparar-catalogo").isDisabled());
    assert.deepEqual(await tree(ids[0]),activado);
    assert.deepEqual(await tree(ids[1]),bAntes);
    const cacheDespues=await a.evaluate(async rutas=>{
      const root=await navigator.storage.getDirectory(),out={};
      for(const ruta of rutas){let d=root;const p=ruta.split("/");
        for(const t of p.slice(0,-1))d=await d.getDirectoryHandle(t);
        out[ruta]=[...new Uint8Array(await (await (await d.getFileHandle(p.at(-1))).getFile()).arrayBuffer())];}
      return out;
    },[cacheRuta(cached),cacheRuta(online)]);
    assert.deepEqual(cacheDespues,cacheAntes);assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
    // Reload offline: no persistent index/cache duplication, local import remains.
    await context.setOffline(true);await p.reload();
    await p.waitForFunction(()=>!document.getElementById("consultar-catalogo").disabled);
    await consulta();await estado.getByText(/Sin un índice cargado/).waitFor();
    assert.equal(await p.locator("#seleccion-dependencias").isDisabled(),false);
    console.log("PASS: catálogo bajo clic, exacta/metadatos, 404, preview, caché offline verificada, activación UUID y lock intacto");
    console.log("PASS: fallback caché corrupta, descarga verificada, colisión, SHA alterado, POM no activable, sin red externa / caché duplicada");
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
