const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {createHash}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const {readFile,writeFile,mkdir,mkdtemp,rm,realpath}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join,resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
const sha=x=>createHash("sha256").update(x).digest("hex");
const GOOGLE34="6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad";
const prefijo="/apkc-studio/";
(async()=>{
  const dist=await realpath(process.argv[2]),jdk=process.env.JAVA_HOME;
  const sdk=await readFile(process.env.GOOGLE_JAR_34);
  assert.equal(sdk.length,26361808);assert.equal(sha(sdk),GOOGLE34);
  assert(jdk,"Full JDK required");
  const tmp=await mkdtemp(join(tmpdir(),"apkc-dep-cycle-"));
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
  const server=createServer(async(req,res)=>{
    const rel=new URL(req.url,"http://localhost").pathname;
    const headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
    if(rel===prefijo+"fixture-sdk34.jar")return res.writeHead(200,headers).end(sdk);
    const path=resolve(dist,rel.slice(prefijo.length)||"index.html");
    if(!rel.startsWith(prefijo)||!path.startsWith(dist+sep))return res.writeHead(404).end();
    try{const bytes=await readFile(path);res.writeHead(200,{...headers,"Content-Type":mime[extname(path)]||"application/octet-stream"}).end(bytes);}
    catch{res.writeHead(404).end();}
  });
  let browser;
  try{
    async function fixture(numero){
      const dir=join(tmp,"v"+numero),src=join(dir,"Dependency.java"),classes=join(dir,"classes");
      await mkdir(classes,{recursive:true});
      await writeFile(src,"package fixture.local; public final class Dependency { public static int value(){ return "+numero+"; } }");
      execFileSync(join(jdk,"bin","javac"),["--release","8","-d",classes,src]);
      const ruta=join(dir,"inert.jar");
      execFileSync(join(jdk,"bin","jar"),["--create","--file",ruta,"-C",classes,"."]);
      return readFile(ruta);
    }
    const jar=await fixture(17),otroJar=await fixture(29);
    assert.notEqual(sha(jar),sha(otroJar));
    const archivo=buffer=>({name:"dependency.jar",mimeType:"application/java-archive",buffer});
    await new Promise(r=>server.listen(0,"127.0.0.1",r));
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const context=await browser.newContext();
    const url="http://127.0.0.1:"+server.address().port+prefijo;
    const externas=[],errores=[];
    await context.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
    const nueva=async ruta=>{const p=await context.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+ruta);return p;};
    const a=await nueva("");await a.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
    const id=await a.evaluate(async()=>{
      const {CATALOGO_SDK}=await import("./catalogo-sdk.mjs");
      const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
      const ficha=CATALOGO_SDK.porId("google-34"),bytes=await(await fetch("./fixture-sdk34.jar")).arrayBuffer();
      if(bytes.byteLength!==ficha.bytes)throw Error("SDK length");
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
      if(hash!==ficha.sha256)throw Error("SDK fingerprint");
      const partes=CATALOGO_SDK.rutaCanonica(ficha).slice(1).split("/");
      let d=await navigator.storage.getDirectory();
      for(const p of partes.slice(0,-1))d=await d.getDirectoryHandle(p,{create:true});
      const h=await d.getFileHandle(partes.at(-1),{create:true}),w=await h.createWritable();
      await w.write(bytes);await w.close();
      return (await crearProyectoEditablePlantilla({nombre:"Dependencia real",paquete:"com.example.depcycle",plantilla:"hola",api:34})).identidad.id;
    });
    const tree=async id=>new Map((await a.evaluate(async id=>{
      const {capturarFuentesGuardadas}=await import("./proyecto-editable-opfs.mjs");
      return (await capturarFuentesGuardadas(id)).entradas.map(([r,b])=>[r,[...b]]);
    },id)).map(([r,b])=>[r,Buffer.from(b)]));
    const rutaJava="src/com/example/depcycle/MainActivity.java";
    const fuente=`package com.example.depcycle;
public class MainActivity extends android.app.Activity {
  @Override public void onCreate(android.os.Bundle state) {
    super.onCreate(state);
    android.widget.TextView text = new android.widget.TextView(this);
    text.setText(java.lang.String.valueOf(fixture.local.Dependency.value()));
    setContentView(text);
  }
}
`;
    await context.setOffline(true);
    const dep=await nueva("dependencias-copia.html#"+id);
    await dep.waitForFunction(()=>!document.getElementById("seleccion-dependencias").disabled);
    const antes=await tree(id);
    await dep.locator("#seleccion-dependencias").setInputFiles(archivo(jar));
    await dep.locator("#preparar-activacion").click();
    await dep.getByText("Vista previa lista. Nada se ha guardado.",{exact:true}).waitFor();
    assert.deepEqual(await tree(id),antes);
    await dep.locator("#confirmar-activacion").click();
    await dep.getByText("1 archivo activado. No se reemplazó el lock.",{exact:true}).waitFor();
    assert.deepEqual((await tree(id)).get("jar/dependency.jar"),jar);
    console.log("A7.5: verified local dependency activated explicitly offline",sha(jar));
    const editor=await nueva("editor-copia.html#"+id);
    await editor.locator("#texto").waitFor({state:"visible"});
    await editor.locator("#archivos").selectOption(rutaJava);
    await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    await editor.locator("#texto").fill(fuente);
    await editor.getByRole("button",{name:"Guardar",exact:true}).click();
    await editor.getByText("Guardado.",{exact:true}).waitFor();
    assert.equal((await tree(id)).get(rutaJava).toString(),fuente);
    console.log("A7.5: source edited/saved in actual Studio editor");
    const build=(pagina,id)=>pagina.evaluate(async id=>(await import("./build-copia-opfs.mjs")).compilarCopiaDebug(id,"google-34"),id);
    const recuperar=(id)=>a.evaluate(async id=>{
      const {leerContextoProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const {recuperarApkVerificado}=await import("./apk-copia-registro.mjs");
      const ctx=await leerContextoProyectoEditable(id);
      const r=await recuperarApkVerificado(ctx);
      return r?{referencia:r.referencia,bytes:[...new Uint8Array(await r.blob.arrayBuffer())]}:null;
    },id);
    const primera=await build(editor,id);
    const aApk=await recuperar(id);
    assert.equal(sha(Buffer.from(aApk.bytes)),primera.sha256);
    const archivoA=join(tmp,"first.apk");await writeFile(archivoA,Buffer.from(aApk.bytes));
    console.log("A7.5: first signed build",primera.sha256);
    const copia=await a.evaluate(async id=>{
      const {exportarCopiaGuardada}=await import("./exportar-copia-opfs.mjs");
      const {importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
      const zip=await exportarCopiaGuardada(id);
      return (await importarProyectoEditableZip(new Blob([zip.bytes]),{nombre:"Dependencia reimportada",api:34})).identidad.id;
    },id);
    assert.notEqual(copia,id);
    const fuenteA=await tree(id),fuenteB=await tree(copia);
    assert.deepEqual(fuenteB,fuenteA);
    const editorB=await nueva("editor-copia.html#"+copia);
    await editorB.locator("#texto").waitFor({state:"visible"});
    const segunda=await build(editorB,copia),bApk=await recuperar(copia);
    assert.equal(sha(Buffer.from(bApk.bytes)),segunda.sha256);
    const archivoB=join(tmp,"second.apk");await writeFile(archivoB,Buffer.from(bApk.bytes));
    console.log("A7.5: exported ZIP reimported under distinct UUID, identical source bytes; second signed build",segunda.sha256);
    for(const apk of [archivoA,archivoB]){
      const info=execFileSync(process.env.AAPT2||"aapt2",["dump","badging",apk],{encoding:"utf8"});
      assert.match(info,/package: name='com\.example\.depcycle'/);assert.match(info,/targetSdkVersion:'34'/);
      const firmado=execFileSync(process.env.APKSIGNER||"apksigner",["verify","--verbose",apk],{encoding:"utf8"});
      assert.match(firmado,/Verified using v2 scheme.*: true/);
    }
    const contenidos=apk=>execFileSync("unzip",["-Z1",apk],{encoding:"utf8"}).trim().split("\n").filter(n=>/^(?:classes\d*\.dex|AndroidManifest\.xml|resources\.arsc|res\/[^/].*)$/.test(n)).sort();
    const aCont=contenidos(archivoA),bCont=contenidos(archivoB);
    assert.deepEqual(aCont,bCont);assert(aCont.some(r=>r==="classes.dex"));assert(aCont.includes("resources.arsc"));
    for(const ruta of aCont){
      const uno=execFileSync("unzip",["-p",archivoA,ruta]),dos=execFileSync("unzip",["-p",archivoB,ruta]);
      assert.deepEqual(uno,dos,ruta);console.log("A7.5 identical APK entry",ruta,sha(uno));
    }
    let dump="";
    for(const ruta of aCont.filter(n=>/^classes\d*\.dex$/.test(n))) {
      const dex=join(tmp,ruta);
      await writeFile(dex,execFileSync("unzip",["-p",archivoA,ruta]));
      dump+=execFileSync(process.env.DEXDUMP||"dexdump",["-d",dex],{encoding:"utf8"});
    }
    assert.match(dump,/Class descriptor\s+: 'Lfixture\/local\/Dependency;'/);
    assert.match(dump,/invoke-static[^\n]*fixture\/local\/Dependency[.;]+value/);
    console.log("A7.5: external apksigner v2/aapt2 verified, DEX contains fixture class and actual invocation");
    // A different actual JAR with the same name cannot replace the activated one.
    await dep.locator("#seleccion-dependencias").setInputFiles(archivo(otroJar));
    await dep.locator("#preparar-activacion").click();
    await dep.getByText(/Existe una dependencia con bytes distintos/).waitFor();
    assert.deepEqual(await tree(id),fuenteA);
    assert.equal((await recuperar(id)).referencia.sha256,primera.sha256);
    // Remove our synthetic jar from imported project under its real lock.
    // Failed compilation must preserve both last verified APK records and the
    // original project, then a real activation can restore the same bytes.
    await a.evaluate(async id=>navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
      const raiz=await navigator.storage.getDirectory();
      const d=await(await(await raiz.getDirectoryHandle("proyectos")).getDirectoryHandle(id)).getDirectoryHandle("jar");
      await d.removeEntry("dependency.jar");
    }),copia);
    const fallo=await editorB.evaluate(async id=>{
      try{await (await import("./build-copia-opfs.mjs")).compilarCopiaDebug(id,"google-34");}
      catch(e){return {mensaje:e.message,diagnostico:e.diagnostico};}
      return null;
    },copia);
    assert(fallo,"missing dependency should fail build");
    assert.match(fallo.mensaje,/no compiló/);
    assert.match(JSON.stringify(fallo.diagnostico),/fixture|Dependency/i);
    console.log("A7.5: missing dependency build rejected with fixture-specific diagnostic",JSON.stringify(fallo.diagnostico.avisos));
    assert.equal((await recuperar(copia)).referencia.sha256,segunda.sha256);
    assert.equal((await recuperar(id)).referencia.sha256,primera.sha256);
    assert.deepEqual(await tree(id),fuenteA);
    const restaurar=await nueva("dependencias-copia.html#"+copia);
    await restaurar.waitForFunction(()=>!document.getElementById("seleccion-dependencias").disabled);
    await restaurar.locator("#seleccion-dependencias").setInputFiles(archivo(jar));
    await restaurar.locator("#preparar-activacion").click();
    await restaurar.getByText("Vista previa lista. Nada se ha guardado.",{exact:true}).waitFor();
    await restaurar.locator("#confirmar-activacion").click();
    await restaurar.getByText("1 archivo activado. No se reemplazó el lock.",{exact:true}).waitFor();
    assert.deepEqual(await tree(copia),fuenteB);
    assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
    console.log("PASS A7.5: local activation → edit → signed build → offline ZIP roundtrip → equivalent signed build; collision/missing jar preserve verified APKs and restoration");
  }finally{await browser?.close();server.close();await rm(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
