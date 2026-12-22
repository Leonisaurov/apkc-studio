const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {createHash}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const {readFile,mkdtemp,rm,realpath}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join,resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
const sha=x=>createHash("sha256").update(x).digest("hex");
(async()=>{
  const dist=await realpath(process.argv[2]),jdk=process.env.JAVA_HOME;
  const sdk=await readFile(process.env.GOOGLE_JAR_34);
  assert.equal(sdk.length,26361808);assert.equal(sha(sdk),"6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");
  const tmp=await mkdtemp(join(tmpdir(),"apkc-panel-release-")),pass="fixture-local-release-20",alias="fixture-release";
  assert(jdk,"JDK17 required");
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
  const prefix="/apkc-studio/";
  const server=createServer(async(req,res)=>{
    const rel=new URL(req.url,"http://localhost").pathname,headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
    if(rel===prefix+"fixture-sdk34.jar")return res.writeHead(200,headers).end(sdk);
    const path=resolve(dist,rel.slice(prefix.length)||"index.html");
    if(!rel.startsWith(prefix)||!path.startsWith(dist+sep))return res.writeHead(404).end();
    try{const b=await readFile(path);res.writeHead(200,{...headers,"Content-Type":mime[extname(path)]||"application/octet-stream"}).end(b);}
    catch{res.writeHead(404).end();}
  });
  let browser;
  try{
    const key=join(tmp,"fixture.jks"),cert=join(tmp,"fixture.der");
    execFileSync(join(jdk,"bin","keytool"),["-genkeypair","-keystore",key,"-storetype","JKS","-storepass",pass,
      "-keypass",pass,"-alias",alias,"-keyalg","RSA","-keysize","2048","-dname","CN=Panel Release Fixture,O=Local Test,C=US","-validity","365","-noprompt"],{stdio:"ignore"});
    execFileSync(join(jdk,"bin","keytool"),["-exportcert","-keystore",key,"-storepass",pass,"-alias",alias,"-file",cert],{stdio:"ignore"});
    const keyBytes=await readFile(key),certSha=sha(await readFile(cert));
    await new Promise(r=>server.listen(0,"127.0.0.1",r));
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const context=await browser.newContext(process.env.APKC_PRUEBA_TACTIL?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
    const url="http://127.0.0.1:"+server.address().port+prefix,externas=[],errores=[],consoleLogs=[];
    await context.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
    const nueva=async ruta=>{const p=await context.newPage();p.on("pageerror",e=>errores.push(e.message));
      p.on("console",m=>consoleLogs.push(m.text()));await p.goto(url+ruta);return p;};
    const a=await nueva("");await a.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
    const id=await a.evaluate(async()=>{
      const {CATALOGO_SDK}=await import("./catalogo-sdk.mjs");
      const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
      const ficha=CATALOGO_SDK.porId("google-34"),bytes=await(await fetch("./fixture-sdk34.jar")).arrayBuffer();
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
      if(digest!==ficha.sha256)throw Error("SDK hash mismatch");
      const partes=CATALOGO_SDK.rutaCanonica(ficha).slice(1).split("/");
      let d=await navigator.storage.getDirectory();
      for(const n of partes.slice(0,-1))d=await d.getDirectoryHandle(n,{create:true});
      const f=await d.getFileHandle(partes.at(-1),{create:true}),w=await f.createWritable();await w.write(bytes);await w.close();
      return (await crearProyectoEditablePlantilla({nombre:"Panel Release",paquete:"com.example.releasepanel",plantilla:"hola",api:34})).identidad.id;
    });
    await context.setOffline(true);
    const editor=await nueva("editor-copia.html#"+id);await editor.locator("#texto").waitFor({state:"visible"});
    const debug=await editor.evaluate(async id=>(await import("./build-copia-opfs.mjs")).compilarCopiaDebug(id,"google-34"),id);
    const fuentes=async()=>a.evaluate(async id=>{
      const {capturarFuentesGuardadas}=await import("./proyecto-editable-opfs.mjs");
      return (await capturarFuentesGuardadas(id)).entradas.map(([r,b])=>[r,[...b]]);
    },id);
    const inicial=await fuentes();
    const verificarDebug=async()=>a.evaluate(async id=>{
      const {leerContextoProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const {recuperarApkVerificado}=await import("./apk-copia-registro.mjs");
      const ctx=await leerContextoProyectoEditable(id),r=await recuperarApkVerificado(ctx);
      return r.referencia.sha256;
    },id);
    assert.equal(await verificarDebug(),debug.sha256);
    // Simulate a crashed browser's encrypted fixture staging, an active
    // second tab, a foreign marker and an unavailable cleanup operation.
    const temporales=await a.evaluate(async keyBytes=>{
      const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("firmas-temporales-release",{create:true});
      const ids={huerfana:crypto.randomUUID(),activa:crypto.randomUUID(),ajena:crypto.randomUUID(),sinMarca:crypto.randomUUID(),bloqueada:crypto.randomUUID()};
      for(const [tipo,id] of Object.entries(ids)){
        const s=await d.getDirectoryHandle(id,{create:true});
        if(tipo!=="sinMarca"){
          const marca=await s.getFileHandle(".apkc-studio-release-owner.json",{create:true}),w=await marca.createWritable();
          await w.write(JSON.stringify({version:1,owner:tipo==="ajena"?"other-owner":"apkc-studio-release-staging",id})+"\n");await w.close();
        }
        const f=await s.getFileHandle("fixture-cifrado.jks",{create:true}),fw=await f.createWritable();await fw.write(new Uint8Array(keyBytes));await fw.close();
      }
      let listo;const cuando=new Promise(r=>{listo=r;});
      window.finFirmaActiva=navigator.locks.request("apkc-studio:firma-release-staging-v1:"+ids.activa,async()=>{
        await new Promise(resolve=>{window.soltarFirmaActiva=resolve;listo();});
      });
      await cuando;return ids;
    },[...keyBytes]);
    const nombres=()=>a.evaluate(async()=>{
      const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("firmas-temporales-release"),r=[];
      for await(const h of d.values())r.push(h.name);return r.sort();
    });
    const recuperar=await context.newPage();recuperar.on("pageerror",e=>errores.push(e.message));
    await recuperar.addInitScript(bloqueada=>{
      const proto=FileSystemDirectoryHandle.prototype,nativo=proto.removeEntry;
      proto.removeEntry=function(nombre,...args){if(this.name==="firmas-temporales-release"&&nombre===bloqueada)
        return Promise.reject(Error("fixture cleanup unavailable"));return nativo.call(this,nombre,...args);};
    },temporales.bloqueada);
    await recuperar.goto(url+"firma-release-copia.html#"+id);
    await recuperar.getByText(/Operaciones interrumpidas limpiadas: 1/).waitFor();
    assert.match(await recuperar.locator("#estado-limpieza-release").innerText(),/activas de otras pestañas conservadas: 1/);
    assert.match(await recuperar.locator("#estado-limpieza-release").innerText(),/Entradas no reconocidas conservadas: 2/);
    assert.match(await recuperar.locator("#estado-limpieza-release").innerText(),/No se pudo verificar la limpieza de 1/);
    assert.deepEqual(await nombres(),[temporales.activa,temporales.ajena,temporales.sinMarca,temporales.bloqueada].sort());
    await a.evaluate(async()=>{window.soltarFirmaActiva();await window.finFirmaActiva;});
    await recuperar.reload();
    await recuperar.getByText(/Operaciones interrumpidas limpiadas: 1/).waitFor();
    assert.deepEqual(await nombres(),[temporales.ajena,temporales.sinMarca,temporales.bloqueada].sort());
    await recuperar.close();
    await editor.locator("#compilacion > details > summary").click();
    const [panel]=await Promise.all([context.waitForEvent("page"),editor.locator("#firma-release-enlace").click()]);
    panel.on("pageerror",e=>errores.push(e.message));panel.on("console",m=>consoleLogs.push(m.text()));
    assert.ok(editor.url().endsWith("editor-copia.html#"+id));
    await panel.getByText(/Operaciones interrumpidas limpiadas: 1/).waitFor();
    assert.deepEqual(await nombres(),[temporales.ajena,temporales.sinMarca].sort());
    // Only this test owns the synthetic foreign directory, remove it here,
    // not through the application's recovery.
    await a.evaluate(async nombres=>{
      const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("firmas-temporales-release");
      for(const nombre of nombres)await d.removeEntry(nombre,{recursive:true});
    },[temporales.ajena,temporales.sinMarca]);
    console.log("A7.4 recovery: orphan/active lock/foreign marker/failed cleanup proved across tabs");
    await panel.waitForFunction(()=>!document.querySelector("#clave-release").disabled);
    const archivo=()=>({name:"fixture.jks",mimeType:"application/octet-stream",buffer:keyBytes});
    async function inspeccionar(password){
      await panel.locator("#clave-release").setInputFiles(archivo());
      await panel.locator("#pass-inspeccion").fill(password);
      await panel.locator("#inspeccionar-clave").click();
    }
    async function revisar(formato){
      await panel.locator("#formato-release").selectOption(formato);
      await panel.locator("#preparar-release").click();
      await panel.getByText("Revisión lista. Confirma la firma para generar el archivo.",{exact:true}).waitFor();
      assert.match(await panel.locator("#revision-release").innerText(),new RegExp(certSha));
      assert.match(await panel.locator("#revision-release").innerText(),new RegExp(id));
      assert.match(await panel.locator("#revision-release").innerText(),new RegExp(sha(keyBytes)));
      assert(await panel.locator("#firmar-release").isDisabled());
    }
    async function confirmar(password){
      await panel.locator("#pass-firma").fill(password);
      assert(await panel.locator("#firmar-release").isDisabled());
      await panel.locator("#aceptar-release").check();
      await panel.locator("#firmar-release").click();
    }
    await inspeccionar("incorrecta");
    await panel.getByText("No se pudo verificar la clave de release.",{exact:true}).waitFor();
    assert.equal(await panel.locator("#pass-inspeccion").inputValue(),"");
    assert.equal(await panel.locator("#resultado-release").isVisible(),false);
    await inspeccionar(pass);await panel.getByText("Clave identificada. Revisa la compilación.",{exact:true}).waitFor();
    await revisar("apk");await panel.locator("#cancelar-release").click();
    await panel.getByText("Selección descartada. No se cambió el proyecto.",{exact:true}).waitFor();
    assert.equal(await panel.locator("#clave-release").inputValue(),"");
    assert.deepEqual(await fuentes(),inicial);assert.equal(await verificarDebug(),debug.sha256);
    await inspeccionar(pass);await panel.getByText("Clave identificada. Revisa la compilación.",{exact:true}).waitFor();
    await revisar("apk");await confirmar("incorrecta");
    await panel.getByText(/No se confirmó la firma release \(clave\)/).waitFor();
    assert.equal(await panel.locator("#pass-firma").inputValue(),"");
    assert.equal(await panel.locator("#clave-release").inputValue(),"");
    assert.equal(await panel.locator("#resultado-release").isVisible(),false);
    // Source changes after review must reject before a staged signing command.
    await inspeccionar(pass);await panel.getByText("Clave identificada. Revisa la compilación.",{exact:true}).waitFor();
    await revisar("apk");
    await a.evaluate(async id=>navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
      const root=await navigator.storage.getDirectory(),d=await(await root.getDirectoryHandle("proyectos")).getDirectoryHandle(id);
      const h=await d.getFileHandle("fixture-stale.txt",{create:true}),w=await h.createWritable();await w.write("changed");await w.close();
    }),id);
    await confirmar(pass);await panel.getByText(/Las fuentes guardadas cambiaron/).waitFor();
    await a.evaluate(async id=>navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
      const root=await navigator.storage.getDirectory(),d=await(await root.getDirectoryHandle("proyectos")).getDirectoryHandle(id);
      await d.removeEntry("fixture-stale.txt");
    }),id);
    assert.deepEqual(await fuentes(),inicial);
    // Cancel a confirmed operation while its worker/staging is in flight.
    await inspeccionar(pass);await panel.getByText("Clave identificada. Revisa la compilación.",{exact:true}).waitFor();
    await revisar("apk");await confirmar(pass);
    await panel.getByText("Firmando y verificando el archivo local…",{exact:true}).waitFor();
    await a.waitForFunction(async()=> (await navigator.locks.query()).held.some(x=>x.name.startsWith("apkc-studio:firma-release-staging-v1:")));
    await panel.locator("#cancelar-release").click();
    await panel.getByText("Firma cancelada. No se ofrece un archivo.",{exact:true}).waitFor({timeout:120000});
    assert.equal(await panel.locator("#resultado-release").isVisible(),false);
    assert.equal(await panel.locator("#clave-release").inputValue(),"");
    assert.deepEqual(await fuentes(),inicial);assert.equal(await verificarDebug(),debug.sha256);
    const buildIds=[],archivosGuardados=[];
    for(const formato of ["apk","aab"]){
      await inspeccionar(pass);await panel.getByText("Clave identificada. Revisa la compilación.",{exact:true}).waitFor();
      await revisar(formato);await confirmar(pass);
      await panel.getByText("Firma verificada. Puedes descargar el archivo.",{exact:true}).waitFor({timeout:120000});
      assert.equal(await panel.locator("#clave-release").inputValue(),"");assert.equal(await panel.locator("#pass-firma").inputValue(),"");
      const datos=await panel.locator("#datos-artefacto dd").allTextContents();buildIds.push(datos[1]);
      const [download]=await Promise.all([panel.waitForEvent("download"),panel.locator("#descargar-release").click()]);
      const ruta=await download.path(),bytes=await readFile(ruta);
      assert.equal(download.suggestedFilename(),"app-release."+formato);assert.equal(sha(bytes),datos[3]);assert.equal(datos[4],certSha);
      if(formato==="apk"){
        const v=execFileSync(process.env.APKSIGNER||"apksigner",["verify","--verbose","--print-certs",ruta],{encoding:"utf8"});
        assert.match(v,/Verified using v2 scheme.*: true/);assert.match(v,new RegExp(certSha,"i"));
        assert.match(execFileSync(process.env.AAPT2||"aapt2",["dump","badging",ruta],{encoding:"utf8"}),/package: name='com\.example\.releasepanel'/);
      }else{
        assert.match(execFileSync(join(jdk,"bin","jarsigner"),["-verify",ruta],{encoding:"utf8"}),/jar verified\./i);
        assert.match(execFileSync(join(jdk,"bin","keytool"),["-printcert","-jarfile",ruta],{encoding:"utf8"}),new RegExp(certSha.match(/../g).join(":"),"i"));
      }
      await panel.locator("#guardar-release-archivo").click();
      await panel.getByText("Copia release guardada. No se guardó la clave.",{exact:true}).waitFor();
      await panel.locator('[data-build="'+datos[1]+'"]').waitFor();
      archivosGuardados.push({id:datos[1],sha:sha(bytes),formato});
      // Idempotent same build explicit save does not create another row.
      await panel.locator("#guardar-release-archivo").click();
      await panel.getByText("Copia release guardada. No se guardó la clave.",{exact:true}).waitFor();
      await panel.waitForFunction(()=>!document.querySelector("#guardar-release-archivo").disabled);
      assert.equal(await panel.locator("#lista-release-archivo>li").count(),archivosGuardados.length);
      assert.deepEqual(await fuentes(),inicial);assert.equal(await verificarDebug(),debug.sha256);
      console.log("A7.4 panel "+formato+" verified; prior debug unchanged",sha(bytes));
    }
    assert.notEqual(buildIds[0],buildIds[1]);
    await panel.reload();
    await panel.locator('[data-build="'+buildIds[1]+'"]').waitFor();
    for(const f of archivosGuardados){
      const fila=panel.locator('[data-build="'+f.id+'"]');
      const [download]=await Promise.all([panel.waitForEvent("download"),fila.getByRole("button",{name:"Descargar "+f.formato.toUpperCase()}).click()]);
      assert.equal(sha(await readFile(await download.path())),f.sha);
    }
    const primera=panel.locator('[data-build="'+buildIds[0]+'"]');
    await primera.getByRole("button",{name:"Eliminar copia",exact:true}).click();
    await panel.getByRole("dialog").getByRole("button",{name:"Cancelar",exact:true}).click();
    await primera.waitFor();
    await primera.getByRole("button",{name:"Eliminar copia",exact:true}).click();
    await panel.getByRole("dialog").getByRole("button",{name:"Eliminar copia",exact:true}).click();
    await primera.waitFor({state:"detached"});
    assert.equal(await panel.locator("#lista-release-archivo > li").count(),1);
    await panel.reload();await panel.locator('[data-build="'+buildIds[1]+'"]').waitFor();
    assert.equal(await panel.locator("#lista-release-archivo > li").count(),1);
    assert.deepEqual(await fuentes(),inicial);assert.equal(await verificarDebug(),debug.sha256);
    console.log("PASS A7.4 archivo release: APK/AAB guardadas por build, descarga exacta tras recarga, eliminación explícita sin tocar debug.");
    assert.equal(await a.evaluate(async()=>{
      const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("firmas-temporales-release");
      for await(const _ of d.values())return false;return true;
    }),true);
    const store=await panel.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]));
    assert(!store.includes(pass));assert(!store.includes("fixture.jks"));
    assert(consoleLogs.every(s=>!s.includes(pass)&&!s.includes("incorrecta")));
    assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
    assert(await panel.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    console.log("PASS A7.4 visible panel: explicit consent, cancel, bad credentials, stale source, APK/AAB download, debug/project unchanged, no temporary key left, offline");
  }finally{await browser?.close();server.close();await rm(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
