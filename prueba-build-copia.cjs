const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,writeFile,mkdtemp,rm}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {resolve,extname,sep,join}=require("node:path");
const {execFileSync}=require("node:child_process");
const {chromium}=require("playwright");
const prefijo="/apkc-studio/";

(async()=>{
  const dist=await realpath(process.argv[2]);
  const jar=await readFile(process.env.GOOGLE_JAR_34);
  assert.equal(jar.length,26361808);
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",
    ".json":"application/json",".wasm":"application/wasm",".css":"text/css",
    ".webmanifest":"application/manifest+json"};
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,"http://localhost").pathname;
    if(!path.startsWith(prefijo))return res.writeHead(404).end();
    const rel=path.slice(prefijo.length);
    if(rel==="fixture.html"){
      res.setHeader("Cross-Origin-Opener-Policy","same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy","require-corp");
      return res.writeHead(200,{"Content-Type":"text/html"}).end("<title>Build aislado</title>");
    }
    if (!rel.endsWith(".html") && rel) {
      res.setHeader("Cross-Origin-Opener-Policy","same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy","require-corp");
    }
    if(rel==="prueba-google34.jar")return res.end(jar);
    const file=resolve(dist,rel||"index.html");
    if(!file.startsWith(dist+sep))return res.writeHead(404).end();
    try{
      const bytes=await readFile(file);
      res.writeHead(200,{"Content-Type":mime[extname(file)]||"application/octet-stream"}).end(bytes);
    }catch{if(!res.headersSent) res.writeHead(404).end();}
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
    const context=await browser.newContext();
    const url="http://127.0.0.1:"+server.address().port+prefijo;
    await context.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
    const a=await context.newPage(), b=await context.newPage();
    await Promise.all([a.goto(url+"fixture.html"),b.goto(url+"fixture.html")]);
    const inicial=await a.evaluate(async()=>{
      const root=await navigator.storage.getDirectory();
      async function archivo(ruta,datos){
        const p=ruta.split("/");
        let d=root;
        for(const nombre of p.slice(0,-1)) d=await d.getDirectoryHandle(nombre,{create:datos!==undefined});
        const f=await d.getFileHandle(p.at(-1),{create:datos!==undefined});
        if(datos===undefined)return (await f.getFile()).arrayBuffer();
        const w=await f.createWritable();await w.write(datos);await w.close();
      }
      globalThis.archivo=archivo;
      const {buildProject}=await import("./app.js");
      const {CATALOGO_SDK}=await import("./catalogo-sdk.mjs");
      const {abrirRegistroCopias,crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
      const {abrirLecturaDeProyecto}=await import("./lectura-proyecto-opfs.mjs");
      const {prepararProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const registro=await abrirRegistroCopias();
      const copies=[];
      const sdk=CATALOGO_SDK.rutaCanonica(CATALOGO_SDK.porId("google-34")).slice(1);
      const jar=await (await fetch("./prueba-google34.jar")).arrayBuffer();
      globalThis.fixtureJar={sdk,jar};
      await archivo(sdk,jar);
      try {
        for(const app of ["uno","dos"]){
          const pkg="com.copia."+app;
          if(app==="dos")await root.removeEntry("proyecto",{recursive:true});
          const minSdk=app==="uno"?21:23, targetSdk=app==="uno"?33:34;
          const {files}=buildProject({name:"Copia "+app,package:pkg,minsdk:String(minSdk),targetsdk:String(targetSdk),button:true});
          for(const [p,v] of Object.entries(files))await archivo("proyecto/"+p,v);
          let lectura;
          const fs={
            async refrescar(r){
              let d=root;
              try{for(const x of r.slice(1).split("/"))d=await d.getDirectoryHandle(x);}
              catch(e){ if(e.name!=="NotFoundError")throw e;lectura=null;return {tipo:"refrescado"};}
              lectura=abrirLecturaDeProyecto(r,d);return lectura.refrescar(r);
            },
            arbol:()=>lectura?.arbol()??{nodos:[]},
            leer:r=>lectura.leer(r),
            async escribir(p,v){await archivo(p.slice(1),v);return {ok:true};},
            async limpiar(p){
              let d=root;
              const partes=p.slice(1).split("/");
              for(const x of partes.slice(0,-1))d=await d.getDirectoryHandle(x);
              await d.removeEntry(partes.at(-1));
              return {borradoDelDisco:true};
            },
          };
          const copia=crearCopiaProyectoLegacy({fs,registro,generacionActual:()=>app});
          const ticket=await copia.preparar({nombre:app,build:{minSdk,targetSdk,compileSdk:34}});
          const fuente=(await copia.confirmar(ticket)).identidad.id;
          const destino=await prepararProyectoEditable(fuente);
          copies.push({id:destino.identidad.id,fuente,pkg,minSdk,targetSdk,apk:destino.ultimaApk.slice(1),
            llave:destino.rutas.llavesPrivadas.slice(1)+"/debug.jks"});
        }
      } finally { registro.cerrar(); }
      for(const p of ["sdk/ultimo.apk","sdk/ultimo.json","sdk/debug.keystore","proyecto/build/app.apk"])
        await archivo(p,"CENTINELA "+p);
      // Simula el archivo reservado pero vacío de una primera escritura interrumpida.
      await archivo(copies[1].llave,new Uint8Array(0));
      globalThis.digest=async p=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await archivo(p))),v=>v.toString(16).padStart(2,"0")).join("");
      return {copies,legacy:await digest("proyecto/AndroidManifest.xml"),
        fuentes:await Promise.all(copies.map(x=>digest("proyectos/"+x.fuente+"/AndroidManifest.xml")))};
    });
    const [uno,dos]=inicial.copies;
    const build=(p,id,sdk="google-34")=>p.evaluate(async({id,sdk})=>
      (await import("./build-copia-opfs.mjs")).compilarCopiaDebug(id,sdk),{id,sdk});
    await assert.rejects(build(a,uno.id,"google-35"),/Selecciona un SDK/);
    await assert.rejects(build(a,uno.fuente),/no está listo/);
    const res=await Promise.all([build(a,uno.id),build(b,dos.id)]);
    const despues=await a.evaluate(async({copies})=>{
      const result=[];
      for(const x of copies)result.push({
        apk:await digest(x.apk), key:await digest(x.llave),
        fuente:await digest("proyectos/"+x.fuente+"/AndroidManifest.xml"),
        buildDentro:await archivo("proyectos/"+x.id+"/build/app.apk").then(()=>true,e=>{
          if(e.name==="NotFoundError")return false;throw e;
        }),
      });
      const root=await navigator.storage.getDirectory();
      const tmp=await root.getDirectoryHandle("compilaciones-temporales");
      let limpios=true;for await(const _ of tmp.values())limpios=false;
      const centinelas={};
      for(const p of ["sdk/ultimo.apk","sdk/ultimo.json","sdk/debug.keystore","proyecto/build/app.apk"])
        centinelas[p]=new TextDecoder().decode(await archivo(p));
      return {result,limpios,centinelas,legacy:await digest("proyecto/AndroidManifest.xml")};
    },inicial);
    assert.equal(despues.legacy,inicial.legacy);
    assert.deepEqual(despues.result.map(x=>x.fuente),inicial.fuentes);
    assert.deepEqual(despues.result.map(x=>x.apk),res.map(x=>x.sha256));
    assert.notEqual(despues.result[0].key,despues.result[1].key);
    assert.notEqual(res[0].sha256,res[1].sha256);
    assert.ok(despues.limpios && despues.result.every(x=>!x.buildDentro));
    for(const [ruta,texto] of Object.entries(despues.centinelas))assert.equal(texto,"CENTINELA "+ruta);

    const tmp=await mkdtemp(join(tmpdir(),"apkc-build-copia-"));
    try{
      for(const x of [uno,dos]){
        const bytes=await a.evaluate(async p=>Array.from(new Uint8Array(await archivo(p))),x.apk);
        const apk=join(tmp,x.pkg+".apk");await writeFile(apk,Buffer.from(bytes));
        const info=execFileSync(process.env.AAPT2||"aapt2",["dump","badging",apk],{encoding:"utf8"});
        assert.ok(info.includes("package: name='"+x.pkg+"'"),info);
        assert.ok(info.includes("minSdkVersion:'"+x.minSdk+"'")||info.includes("sdkVersion:'"+x.minSdk+"'"),info);
        assert.ok(info.includes("targetSdkVersion:'"+x.targetSdk+"'"),info);
        if(process.env.APKC_VERIFICADOR_LOCAL){
          const firma=execFileSync(process.env.APKC_VERIFICADOR_LOCAL,["verify",apk],{encoding:"utf8"});
          assert.match(firma,/v2 \(APK Signature Scheme v2\): ok/);
        }else{
          const firmado=execFileSync(process.env.APKSIGNER||"apksigner",["verify","--verbose",apk],{encoding:"utf8"});
          assert.match(firmado,/Verified using v2 scheme.*: true/);
        }
      }
    }finally{await rm(tmp,{recursive:true,force:true});}
    console.log("PASS: dos copias compilan simultáneamente; aapt2 valida ambos paquetes y "+
      (process.env.APKC_VERIFICADOR_LOCAL?"APKC nativo":"apksigner")+" valida ambas firmas");

    await a.evaluate(async x=>{
      await archivo("proyectos/"+x.id+"/src/com/copia/uno/MainActivity.java","ESTO NO ES JAVA");
    },uno);
    await assert.rejects(build(a,uno.id),/no compiló/);
    await a.evaluate(async()=>{ const {sdk,jar}=fixtureJar; const copia=jar.slice(0);new Uint8Array(copia)[100]^=1;await archivo(sdk,copia); });
    await assert.rejects(build(a,dos.id),/JAR no coincide/);
    assert.deepEqual(await a.evaluate(async copias=>Promise.all(copias.map(x=>digest(x.apk))),[uno,dos]),
      res.map(x=>x.sha256));
    console.log("PASS: una compilación fallida y un SDK alterado no reemplazan ninguna última APK");
    await a.evaluate(async x=>{
      const {sdk,jar}=fixtureJar; await archivo(sdk,jar);
      const ruta="proyectos/"+x.id+"/AndroidManifest.xml";
      const original=new TextDecoder().decode(await archivo(ruta));
      const cambio=original.replace("Copia dos","Copia editada");
      if(cambio===original)throw Error("El fixture no cambió el nombre en el manifiesto.");
      await archivo(ruta,cambio);
    },dos);
    const [rehecho,otraPestana]=await Promise.all([build(a,dos.id),build(b,dos.id)]);
    assert.notEqual(rehecho.sha256,res[1].sha256);
    assert.notEqual(rehecho.solicitud,res[1].solicitud);
    assert.equal(otraPestana.solicitud,rehecho.solicitud);
    assert.deepEqual(await a.evaluate(async copias=>Promise.all(copias.map(x=>digest(x.llave))),[uno,dos]),
      despues.result.map(x=>x.key));
    const apks=await a.evaluate(async copias=>Promise.all(copias.map(x=>digest(x.apk))),[uno,dos]);
    assert.equal(apks[0],res[0].sha256);
    assert.ok([rehecho.sha256,otraPestana.sha256].includes(apks[1]));
    console.log("Prueba del editor real: abriendo enlace directo antes del Service Worker.");
    const editor=await context.newPage();
    const errores=[];
    editor.on("pageerror",e=>errores.push(e.message));
    const rutaEditor=url+"editor-copia.html#"+dos.id;
    await editor.goto(rutaEditor);
    await editor.getByText("Compilar APK de prueba",{exact:true}).click();
    await editor.getByText(/Abre APKC Studio desde el enlace/).waitFor();
    assert.ok(await editor.getByRole("button",{name:"Compilar",exact:true}).isDisabled());
    console.log("Prueba del editor real: arrancando el Service Worker de Studio.");
    await editor.goto(url);
    await editor.waitForFunction(()=>crossOriginIsolated && !!navigator.serviceWorker.controller);
    console.log("Prueba del editor real: Service Worker controla la subruta.");
    await editor.goto(rutaEditor);
    await editor.getByText("Compilar APK de prueba",{exact:true}).click();
    await editor.getByText("Se compilan solo los cambios guardados.",{exact:true}).waitFor();
    const campo=editor.locator("#texto");
    const xml=await campo.inputValue();
    await campo.fill(xml.replace("Copia editada","Copia desde editor"));
    assert.ok(await editor.getByRole("button",{name:"Compilar",exact:true}).isDisabled());
    await editor.getByRole("button",{name:"Guardar",exact:true}).click();
    await editor.getByText("Guardado.",{exact:true}).waitFor();
    await editor.getByRole("button",{name:"Compilar",exact:true}).click();
    const campoEstado=editor.locator("#estado-compilar");
    await editor.waitForFunction(()=>document.querySelector("#estado-compilar").textContent!=="Compilando y verificando…",null,{timeout:123000});
    assert.equal(await campoEstado.textContent(),"APK de prueba verificado.");
    const [descarga]=await Promise.all([editor.waitForEvent("download"),
      editor.getByRole("button",{name:"Descargar APK",exact:true}).click()]);
    assert.equal(descarga.suggestedFilename(),dos.pkg+"-debug.apk");
    const bytes=await readFile(await descarga.path());
    const digest=require("node:crypto").createHash("sha256").update(bytes).digest("hex");
    assert.equal(digest,await a.evaluate(x=>globalThis.digest(x.apk),dos));
    assert.deepEqual(errores,[]);
    await campo.fill(xml);
    assert.ok(await editor.getByRole("button",{name:"Descargar APK anterior",exact:true}).isVisible());
    await editor.getByRole("button",{name:"Guardar",exact:true}).click();
    await editor.getByText("Guardado.",{exact:true}).waitFor();
    assert.ok(await editor.getByRole("button",{name:"Descargar APK anterior",exact:true}).isVisible());
    console.log("PASS: editor real en subruta con CSP del Service Worker, guardado requerido y descarga de APK");
    const verificadas=await a.evaluate(async({x,sha256,tamano})=>{
      const m=await import("./build-copia-opfs.mjs");
      const blob=await m.leerApkCompiladoDeCopia(x.id,{ruta:"/"+x.apk,sha256,bytes:tamano});
      const anterior=await archivo(x.apk);
      try{
        // Simula otra publicación después de liberar el candado de descarga.
        await archivo(x.apk,"APK posterior");
        return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),
          v=>v.toString(16).padStart(2,"0")).join("");
      }finally{await archivo(x.apk,anterior);}
    },{x:dos,sha256:digest,tamano:bytes.length});
    assert.equal(verificadas,digest);
    console.log("PASS: la descarga conserva los bytes verificados aunque se publique otro APK");
    await a.evaluate(async x=>archivo(x.llave,new Uint8Array(0)),dos);
    await assert.rejects(build(b,dos.id),/Falta la clave debug/);
    assert.equal(await a.evaluate(x=>globalThis.digest(x.apk),dos),digest);
    console.log("PASS: dos pestañas recompilan la misma copia con una sola clave y no rotan la firma si falta esa clave");
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
