const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {createHash}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const {readFile,writeFile,mkdir,mkdtemp,rm,realpath}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join,resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");

(async()=>{
  const dist=await realpath(process.argv[2]),prefix="/apkc-studio/";
  const jdk=process.env.JAVA_HOME;
  assert(jdk,"JAVA_HOME must point to a full local JDK");
  const tmp=await mkdtemp(join(tmpdir(),"apkc-deps-fixture-"));
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
  const server=createServer(async(req,res)=>{
    const rel=new URL(req.url,"http://localhost").pathname;
    const path=resolve(dist,rel.slice(prefix.length)||"index.html");
    if(!rel.startsWith(prefix)||!path.startsWith(dist+sep))return res.writeHead(404).end();
    try{const bytes=await readFile(path);res.writeHead(200,{"Content-Type":mime[extname(path)]||"application/octet-stream","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(bytes);}
    catch{res.writeHead(404).end();}
  });
  let browser;
  try{
    // Authored inert Java source: compile/JAR only, no execution.
    await mkdir(join(tmp,"classes"));
    await writeFile(join(tmp,"Fixture.java"),"package fixture; public final class Fixture { public static int value(){ return 17; } }");
    execFileSync(join(jdk,"bin","javac"),["--release","8","-d",join(tmp,"classes"),join(tmp,"Fixture.java")]);
    execFileSync(join(jdk,"bin","jar"),["--create","--file",join(tmp,"fixture.jar"),"-C",join(tmp,"classes"),"."]);
    const jar=await readFile(join(tmp,"fixture.jar"));
    const sha=x=>createHash("sha256").update(x).digest("hex");
    const {zipDelArbol}=await import("./proyecto.js");
    const data=s=>Buffer.from(s);
    const xml=data("<resources><string name=\"fixture\">Prueba</string></resources>");
    const aar=Buffer.from(zipDelArbol([["classes.jar",jar],["res/values/fixture.xml",xml],
      ["AndroidManifest.xml",data("<manifest package=\"fixture\"/>")]]));
    const zip=Buffer.from(zipDelArbol([["jar/extra.jar",jar],["res/__deps/abcdef01/values/fixture.xml",xml]]));
    const paqueteMalo=Buffer.from(zipDelArbol([["jar/reject.jar",jar],["src/No.java",data("class No {}")]]));
    const archivo=(name,buffer)=>({name,mimeType:"application/zip",buffer});
    const seleccion=[archivo("fixture.jar",jar),archivo("library.aar",aar),archivo("bundle.zip",zip)];
    await new Promise(r=>server.listen(0,"127.0.0.1",r));
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const context=await browser.newContext(process.env.APKC_PRUEBA_TACTIL?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
    const url="http://127.0.0.1:"+server.address().port+prefix;
    const externas=[];await context.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
    const a=await context.newPage();await a.goto(url);await a.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
    const ids=await a.evaluate(async()=>{
      const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
      const crear=async(n,p)=>(await crearProyectoEditablePlantilla({nombre:n,paquete:p,plantilla:"hola",api:34})).identidad.id;
      return [await crear("Activación A","com.example.acta"),await crear("Activación B","com.example.actb")];
    });
    const tree=async(id)=>new Map((await a.evaluate(async id=>{
      const {capturarFuentesGuardadas}=await import("./proyecto-editable-opfs.mjs");
      return (await capturarFuentesGuardadas(id)).entradas.map(([ruta,b])=>[ruta,[...b]]);
    },id)).map(([p,b])=>[p,Buffer.from(b)]));
    const escribir=(id,ruta,bytes)=>a.evaluate(async({id,ruta,bytes})=>{
      await navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
        let d=await (await navigator.storage.getDirectory()).getDirectoryHandle("proyectos");
        d=await d.getDirectoryHandle(id);
        const partes=ruta.split("/");
        for(const p of partes.slice(0,-1))d=await d.getDirectoryHandle(p,{create:true});
        const h=await d.getFileHandle(partes.at(-1),{create:true}),w=await h.createWritable();
        await w.write(new Uint8Array(bytes));await w.close();
      });
    },{id,ruta,bytes:[...bytes]});
    await escribir(ids[0],"jar/previous.jar",jar);
    const anterior={version:1,origen:"fixture anterior",extra:{conservar:true},artefactos:[
      {ruta:"jar/previous.jar",bytes:jar.length,sha256:sha(jar),origen:"manual",extra:"preservar"}]};
    await escribir(ids[0],"deps.importado.json",data(JSON.stringify(anterior)));
    const bAntes=await tree(ids[1]);
    await context.setOffline(true);
    const errores=[];
    const abrir=async id=>{
      const p=await context.newPage();p.on("pageerror",e=>errores.push(e.message));
      await p.goto(url+"dependencias-copia.html#"+id);
      await p.locator("#seleccion-dependencias").waitFor();
      await p.waitForFunction(()=>!document.getElementById("seleccion-dependencias").disabled);
      return p;
    };
    const p=await abrir(ids[0]);
    await p.locator("#crear-lock").click();
    await p.getByText("Lock guardado en este proyecto. Las dependencias no se modificaron.",{exact:true}).waitFor();
    const antes=await tree(ids[0]);const lock=antes.get("deps.lock.json");
    const competidor=await abrir(ids[0]);
    async function preparar(p,files){
      await p.locator("#seleccion-dependencias").setInputFiles(files);
      await p.locator("#preparar-activacion").click();
    }
    await preparar(p,seleccion);
    await p.getByText("Vista previa lista. Nada se ha guardado.",{exact:true}).waitFor();
    assert.deepEqual(await tree(ids[0]),antes);
    assert.match(await p.locator("#rutas-activacion").innerText(),new RegExp(sha(jar)));
    assert.match(await p.locator("#rutas-activacion").innerText(),/jar\/library.jar/);
    assert.equal(await p.locator("#rutas-activacion>li").count(),5);
    await p.locator("#cancelar-activacion").click();
    assert.deepEqual(await tree(ids[0]),antes);
    await preparar(p,seleccion);await preparar(competidor,seleccion);
    for(const page of [p,competidor])await page.getByText("Vista previa lista. Nada se ha guardado.",{exact:true}).waitFor();
    await p.locator("#confirmar-activacion").click();
    await p.getByText("5 archivos activados. No se reemplazó el lock.",{exact:true}).waitFor();
    const despues=await tree(ids[0]);
    for(const ruta of ["jar/fixture.jar","jar/library.jar","jar/extra.jar"])assert.deepEqual(despues.get(ruta),jar);
    assert.deepEqual(despues.get("res/__deps/abcdef01/values/fixture.xml"),xml);
    assert.deepEqual(despues.get("deps.lock.json"),lock);
    const reg=JSON.parse(despues.get("deps.importado.json"));
    assert.deepEqual(reg.extra,anterior.extra);assert.deepEqual(reg.artefactos[0],anterior.artefactos[0]);
    assert.equal(reg.artefactos.length,6);
    await competidor.locator("#confirmar-activacion").click();
    await competidor.getByText(/El proyecto guardado cambió/).waitFor();
    assert.deepEqual(await tree(ids[0]),despues);
    await preparar(p,seleccion);
    await p.getByText("Todo coincide; no hay cambios que realizar.",{exact:true}).waitFor();
    assert(await p.locator("#confirmar-activacion").isDisabled());
    await preparar(p,[archivo("forbidden.zip",paqueteMalo)]);
    await p.getByText(/Entrada fuera de las carpetas/).waitFor();
    assert.deepEqual(await tree(ids[0]),despues);
    await preparar(p,[archivo("fixture.jar",data("distinct"))]);
    await p.getByText(/Existe una dependencia con bytes distintos/).waitFor();
    assert.deepEqual(await tree(ids[0]),despues);
    // Actual OPFS write failure after earlier owned files/dirs are created.
    // Preserve existing files and directories, roll back only new entries.
    const rollbackZip=Buffer.from(zipDelArbol([["jar/rollback.jar",jar],
      ["lib/riscv64/probe.so",data("inert")],["res/__deps/abcdef02/values/rollback.xml",xml]]));
    await preparar(p,[archivo("rollback.zip",rollbackZip)]);
    await p.getByText("Vista previa lista. Nada se ha guardado.",{exact:true}).waitFor();
    await p.evaluate(()=>{
      const proto=FileSystemFileHandle.prototype;const nativo=proto.createWritable;
      proto.createWritable=function(...a){if(this.name==="rollback.xml")return Promise.reject(new DOMException("fixture failure","QuotaExceededError"));return nativo.apply(this,a);};
    });
    await p.locator("#confirmar-activacion").click();
    await p.getByText(/Activación revertida: fixture failure/).waitFor();
    assert.deepEqual(await tree(ids[0]),despues);
    // A close failure after bytes committed is not reported as a failed
    // transaction when both artifact and exact appended descriptor read back.
    await preparar(p,[archivo("close-confirmed.jar",jar)]);
    await p.getByText("Vista previa lista. Nada se ha guardado.",{exact:true}).waitFor();
    await p.evaluate(()=>{
      const proto=FileSystemFileHandle.prototype;const previo=proto.createWritable;
      proto.createWritable=async function(...a){
        const w=await previo.apply(this,a);if(this.name!=="deps.importado.json")return w;
        return {write:v=>w.write(v),abort:()=>w.abort(),close:async()=>{await w.close();throw new Error("simulated post-commit rejection");}};
      };
    });
    await p.locator("#confirmar-activacion").click();
    await p.getByText("1 archivo activado. No se reemplazó el lock.",{exact:true}).waitFor();
    const final=await tree(ids[0]);assert.deepEqual(final.get("jar/close-confirmed.jar"),jar);
    assert.equal(JSON.parse(final.get("deps.importado.json")).artefactos.length,7);
    assert.deepEqual(final.get("deps.lock.json"),lock);
    const exportado=await a.evaluate(async id=>{
      const {exportarCopiaGuardada}=await import("./exportar-copia-opfs.mjs");
      const {leerProyectoZip}=await import("./zip-fuentes.mjs");
      const zip=await exportarCopiaGuardada(id);
      return (await leerProyectoZip(new Blob([zip.bytes]),34)).entradas.map(([r,b])=>[r,[...b]]);
    },ids[0]);
    const exportMap=new Map(exportado.map(([r,b])=>[r,Buffer.from(b)]));
    for(const [ruta,b] of final)if(!ruta.endsWith("/"))assert.deepEqual(exportMap.get(ruta),b,ruta);
    assert.deepEqual(await tree(ids[1]),bAntes);
    // An actual legacy commit with verification made unavailable is *not*
    // reported as success or reverted blindly. Keep potential committed bytes.
    const amb=await abrir(ids[1]);
    await preparar(amb,[archivo("ambiguous.jar",jar)]);
    await amb.getByText("Vista previa lista. Nada se ha guardado.",{exact:true}).waitFor();
    await amb.evaluate(()=>{
      const proto=FileSystemFileHandle.prototype,crear=proto.createWritable,leer=proto.getFile;
      let ocultar=false;
      proto.createWritable=async function(...a){
        const w=await crear.apply(this,a);if(this.name!=="deps.importado.json")return w;
        return {write:v=>w.write(v),abort:()=>w.abort(),close:async()=>{await w.close();ocultar=true;throw Error("post-commit test");}};
      };
      proto.getFile=function(...a){
        if(ocultar&&this.name==="deps.importado.json")return Promise.reject(Error("readback unavailable"));
        return leer.apply(this,a);
      };
    });
    await amb.locator("#confirmar-activacion").click();
    await amb.getByText(/Activación ambigua: no se pudo verificar el registro final/).waitFor();
    const dudoso=await tree(ids[1]);
    assert.deepEqual(dudoso.get("jar/ambiguous.jar"),jar);
    assert.equal(JSON.parse(dudoso.get("deps.importado.json")).artefactos[0].ruta,"jar/ambiguous.jar");
    assert.deepEqual(await tree(ids[0]),final);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
    console.log("PASS: activación local OPFS offline, JAR real, AAR/ZIP, cancelación, UUID, revisión obsoleta, rollback/close verificado y ZIP exacto");
  }finally{await browser?.close();server.close();await rm(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
