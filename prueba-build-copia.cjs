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
    const sembrarCopias=p=>p.evaluate(async()=>{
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
          const {files}=buildProject({name:"Copia "+app,package:pkg,template:"contador",minsdk:String(minSdk),targetsdk:String(targetSdk),button:true});
          if(app==="dos") {
            files["res/values/strings.xml"]='<resources><string name="app_name">Copia dos</string></resources>';
            const java="src/"+pkg.replaceAll(".","/")+"/MainActivity.java";
            const original=files[java], cambiado=original.replace('Log.d("Contador"',
              'MainActivity.this.getSystemService("power");\n                Log.d("Contador"');
            if(cambiado===original) throw Error("No se pudo generar el testigo de limitaciones.");
            files[java]=cambiado;
          }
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
      globalThis.registroApk=async(id, escribe)=>{
        const db=await new Promise((resolve,reject)=>{
          const r=indexedDB.open("apkc-studio:apks-verificadas-copia");
          r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
        });
        try{
          return await new Promise((resolve,reject)=>{
            const tx=db.transaction("ultimas",escribe===undefined?"readonly":"readwrite");
            const t=tx.objectStore("ultimas");
            const q=escribe===undefined?t.get(id):t.put(escribe);
            tx.oncomplete=()=>resolve(q.result);tx.onabort=()=>reject(tx.error);
          });
        }finally{db.close();}
      };
      globalThis.huellaApk=async id=>{
        const fila=await registroApk(id);
        const hash=await crypto.subtle.digest("SHA-256",await fila.blob.arrayBuffer());
        return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");
      };

      return {copies,legacy:await digest("proyecto/AndroidManifest.xml"),
        fuentes:await Promise.all(copies.map(x=>digest("proyectos/"+x.fuente+"/AndroidManifest.xml")))};
    });
    const inicial=await sembrarCopias(a);
    const [uno,dos]=inicial.copies;
    const build=(p,id,sdk="google-34")=>p.evaluate(async({id,sdk})=>
      (await import("./build-copia-opfs.mjs")).compilarCopiaDebug(id,sdk),{id,sdk});
    await assert.rejects(build(a,uno.id,"google-35"),/Selecciona un SDK/);
    await assert.rejects(build(a,uno.fuente),/no está listo/);
    const res=await Promise.all([build(a,uno.id),build(b,dos.id)]);
    const despues=await a.evaluate(async({copies})=>{
      const result=[];
      for(const x of copies)result.push({
        apk:await huellaApk(x.id), key:await digest(x.llave),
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
        const bytes=await a.evaluate(async p=>Array.from(new Uint8Array(await (await registroApk(p)).blob.arrayBuffer())),x.id);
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
      await archivo("proyectos/"+x.id+"/src/com/copia/uno/MainActivity.java",
        "package com.copia.uno;\nclass MainActivity { int f() { return desconocido; } }");
    },uno);
    const falloFuente=await a.evaluate(async x=>{
      try{await (await import("./build-copia-opfs.mjs")).compilarCopiaDebug(x.id,"google-34");}
      catch(e){return {mensaje:e.message,diagnostico:e.diagnostico};}
      return null;
    },uno);
    assert.match(falloFuente?.mensaje??"",/no compiló/);
    assert.ok(falloFuente.diagnostico?.avisos.some(x=>x.ruta==="src/com/copia/uno/MainActivity.java" && x.numero===2),
      JSON.stringify(falloFuente.diagnostico));
    await a.evaluate(async()=>{ const {sdk,jar}=fixtureJar; const copia=jar.slice(0);new Uint8Array(copia)[100]^=1;await archivo(sdk,copia); });
    await assert.rejects(build(a,dos.id),/JAR no coincide/);
    assert.deepEqual(await a.evaluate(async copias=>Promise.all(copias.map(x=>huellaApk(x.id))),[uno,dos]),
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
    const apks=await a.evaluate(async copias=>Promise.all(copias.map(x=>huellaApk(x.id))),[uno,dos]);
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
    const selectorCompleto=editor.locator("#archivos");
    await selectorCompleto.selectOption("src/com/copia/dos/MainActivity.java");
    await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    const javaOriginal=await campo.inputValue();
    const dialogoCompleto=editor.getByRole("dialog",{name:"Sugerencias locales",exact:true});
    const pedirCompleto=()=>editor.getByRole("button",{name:"Completar",exact:true}).click();
    await campo.fill("android.widget.TextView.setTe");
    await pedirCompleto();
    const setText=dialogoCompleto.getByRole("button",{name:/^setText/}).first();
    await setText.waitFor();
    assert.match(await dialogoCompleto.locator("#estado-completar-copia").textContent(),/Google.*API 34/i);
    await setText.click();await dialogoCompleto.waitFor({state:"hidden"});
    assert.equal(await campo.inputValue(),"android.widget.TextView.setText");
    await editor.getByRole("button",{name:"Deshacer",exact:true}).click();
    assert.equal(await campo.inputValue(),"android.widget.TextView.setTe");
    // El índice en memoria no puede reutilizar un JAR alterado de idéntico tamaño.
    await a.evaluate(async()=>{const {sdk,jar}=fixtureJar;const copia=jar.slice(0);new Uint8Array(copia)[100]^=1;await archivo(sdk,copia);});
    await pedirCompleto();
    await dialogoCompleto.getByText(/No se dispone de un índice SDK verificado/).waitFor();
    assert.equal(await dialogoCompleto.locator("li").count(),0);
    await dialogoCompleto.getByRole("button",{name:"Cerrar",exact:true}).click();
    await a.evaluate(async()=>{const {sdk,jar}=fixtureJar;await archivo(sdk,jar);});
    await editor.getByRole("button",{name:"Descartar mi borrador",exact:true}).click();
    await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    assert.equal(await campo.inputValue(),javaOriginal);
    await selectorCompleto.selectOption("AndroidManifest.xml");
    await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    await campo.fill('<application android:label="@string/app_n');
    await pedirCompleto();
    const recursoCompleto=dialogoCompleto.getByRole("button",{name:/app_name/}).first();
    await recursoCompleto.waitFor();await recursoCompleto.click();
    assert.match(await campo.inputValue(),/@string\/app_name/);
    await editor.getByRole("button",{name:"Descartar mi borrador",exact:true}).click();
    await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    assert.equal(await campo.inputValue(),xml);
    console.log("PASS: autocompletado SDK34 real filtra JAR alterado, inserta métodos y recursos locales con historial");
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
    assert.equal(digest,await a.evaluate(x=>globalThis.huellaApk(x.id),dos));
    const metadatos=await a.evaluate(async x=>{
      const r=await registroApk(x.id);
      return [r.sdk,r.revisionProyecto,r.sha256,r.bytes+" bytes"];
    },dos);
    async function comprobarFicha(p) {
      const ficha=p.locator("#ficha-apk-copia");
      await ficha.getByText("Origen de la APK",{exact:true}).click();
      assert.deepEqual(await ficha.locator("dd").allTextContents(),metadatos);
      assert.equal(await ficha.locator("#ficha-huella-copia").textContent(),digest);
    }
    await comprobarFicha(editor);
    const comparar=p=>p.getByRole("button",{name:"Comparar con las fuentes guardadas",exact:true}).click();
    const coincide=p=>p.getByText("En esta comprobación, las fuentes guardadas coinciden con la APK. No incluye borradores.",{exact:true}).waitFor();
    await comparar(editor);
    await coincide(editor);
    assert.equal(editor.workers().length,0);
    assert.deepEqual(errores,[]);
    await campo.fill(xml);
    await comparar(editor);
    await coincide(editor);
    assert.ok(await editor.getByRole("button",{name:"Descargar APK anterior",exact:true}).isVisible());
    await editor.getByRole("button",{name:"Guardar",exact:true}).click();
    await editor.getByText("Guardado.",{exact:true}).waitFor();
    assert.ok(await editor.getByRole("button",{name:"Descargar APK anterior",exact:true}).isVisible());
    console.log("PASS: editor real en subruta con CSP del Service Worker, guardado requerido y descarga de APK");
    const editorFallo=await context.newPage();
    await editorFallo.goto(url+"editor-copia.html#"+uno.id);
    await editorFallo.getByText("Compilar APK de prueba",{exact:true}).click();
    await editorFallo.getByText("Se compilan solo los cambios guardados.",{exact:true}).waitFor();
    await editorFallo.getByRole("button",{name:"Compilar",exact:true}).click();
    await editorFallo.getByText("APKC no compiló esta copia.",{exact:true}).waitFor({timeout:123000});
    const vinculo=editorFallo.locator("#lista-fallos-build-copia").getByRole("button",{name:/MainActivity\.java:2/}).first();
    await vinculo.waitFor();await vinculo.click();
    await editorFallo.getByText("Línea reportada 2 en la fuente verificada.",{exact:true}).waitFor();
    const javaFallo=editorFallo.locator("#texto");
    assert.equal(await javaFallo.evaluate(e=>e.selectionStart), "package com.copia.uno;\n".length);
    await javaFallo.fill("package com.copia.uno;\nclass MainActivity {}");
    await vinculo.click();
    await editorFallo.getByText(/Hay un archivo no disponible o con borrador/).waitFor();
    assert.equal(await javaFallo.inputValue(),"package com.copia.uno;\nclass MainActivity {}");
    assert.equal(await a.evaluate(id=>huellaApk(id),uno.id),res[0].sha256);
    await editorFallo.close();
    console.log("PASS: diagnóstico de compilador real abre línea de fuente verificada y rechaza borrador posterior");
    const verificadas=await a.evaluate(async x=>{
      const m=await import("./build-copia-opfs.mjs");
      const ref=await m.localizarUltimoApkDeCopia(x.id);
      const blob=await m.leerApkCompiladoDeCopia(x.id,ref);
      const original=await registroApk(x.id);
      try{
        // Un reemplazo posterior no altera el Blob ya verificado y exportado.
        await registroApk(x.id,{...original,publicacion:crypto.randomUUID()});
        let stale=false;
        try{await m.leerApkCompiladoDeCopia(x.id,ref);}
        catch(e){stale=/reemplazó/.test(e.message);}
        const hash=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
        return {stale,digest:Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("")};
      }finally{await registroApk(x.id,original);}
    },dos);
    assert.deepEqual(verificadas,{stale:true,digest});
    console.log("PASS: la descarga conserva los bytes verificados aunque se publique otro APK");

    const antesAborto=await a.evaluate(async x=>(await registroApk(x.id)).publicacion,dos);
    await assert.rejects(a.evaluate(async x=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(...args){
        const q=put.apply(this,args);
        if(this.transaction.db.name==="apkc-studio:apks-verificadas-copia" && this.name==="ultimas")
          this.transaction.abort();
        return q;
      };
      try{return await (await import("./build-copia-opfs.mjs")).compilarCopiaDebug(x.id,"google-34");}
      finally{IDBObjectStore.prototype.put=put;}
    },dos),/No se confirmó el APK/);
    assert.equal(await a.evaluate(async x=>(await registroApk(x.id)).publicacion,dos),antesAborto);
    assert.equal(await a.evaluate(x=>huellaApk(x.id),dos),digest);
    console.log("PASS: al abortar la publicación en IndexedDB se preservan juntos bytes y procedencia anteriores");

    await context.setOffline(true);
    await editor.reload();
    await editor.getByText("Compilar APK de prueba",{exact:true}).click();
    await editor.getByText("Último APK verificado guardado en este navegador.",{exact:true}).waitFor();
    assert.equal(editor.workers().length,0);
    await comprobarFicha(editor);
    assert.equal(editor.workers().length,0);
    console.log("PASS: ficha de APK conserva SDK, revisión y huella exactos al recargar sin conexión");
    await comparar(editor);
    await editor.getByText("En esta comprobación, las fuentes guardadas difieren de las usadas para crear la APK. No incluye borradores.",{exact:true}).waitFor();
    assert.equal(editor.workers().length,0);
    console.log("PASS: fuentes guardadas comparadas con la APK sin compilar, incluso sin conexión");
    const [offline]=await Promise.all([editor.waitForEvent("download"),
      editor.getByRole("button",{name:"Descargar APK anterior",exact:true}).click()]);
    assert.deepEqual(await readFile(await offline.path()),bytes);
    await context.setOffline(false);
    console.log("PASS: después de recargar sin red se descarga el último APK sin iniciar el compilador");

    const autor=await a.evaluate(async ({uno,dos})=>{
      const {leerContextoProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const {CATALOGO_SDK,crearSeleccionSdk}=await import("./catalogo-sdk.mjs");
      const {crearSolicitudBuild,crearArtefactoBuild}=await import("./servicio-build.mjs");
      const {publicarApkVerificado}=await import("./apk-copia-registro.mjs");
      const [a,b]=await Promise.all([leerContextoProyectoEditable(uno.id),leerContextoProyectoEditable(dos.id)]);
      const prev=await registroApk(dos.id);
      const ficha=CATALOGO_SDK.porId("google-34");
      const solicitud=(x)=>crearSolicitudBuild({
        proyecto:x.rutas.raiz,revisionProyecto:prev.revisionProyecto,tipo:"debug",incremental:false,v4:false,
        sdk:{api:34,codename:"14",ruta:CATALOGO_SDK.rutaCanonica(ficha),
          seleccionSdk:crearSeleccionSdk({...x.identidad.build,proyectoId:x.rutas.raiz,descriptorId:ficha.id})},
        keystore:{ruta:x.rutas.llavesPrivadas+"/debug.jks",alias:"androiddebugkey"},
      });
      const bytes=await prev.blob.arrayBuffer(), sa=solicitud(a), sb=solicitud(b);
      const artAjeno=await crearArtefactoBuild(sa,{ruta:b.ultimaApk,bytes});
      const artPropio=await crearArtefactoBuild(sb,{ruta:b.ultimaApk,bytes});
      const corrupto=new Uint8Array(bytes.slice(0));corrupto[0]^=1;
      let rechazo=0;
      for(const [s,d,datos] of [[sa,artAjeno,bytes],[sb,artPropio,corrupto]]){
        try{await publicarApkVerificado(b,s,d,datos);}
        catch(e){if(/no corresponde/.test(e.message))rechazo++;else throw e;}
      }
      return {rechazo,anterior:(await registroApk(dos.id)).publicacion===prev.publicacion};
    },{uno,dos});
    assert.deepEqual(autor,{rechazo:2,anterior:true});
    console.log("PASS: una solicitud ajena o unos bytes sin su huella no sustituyen el APK existente");
    const casos=await a.evaluate(async ({uno,dos})=>{
      const m=await import("./build-copia-opfs.mjs");
      const original=await registroApk(dos.id), otro=await registroApk(uno.id);
      const datos=new Uint8Array(await original.blob.arrayBuffer());datos[0]^=1;
      await registroApk(dos.id,{...original,blob:new Blob([datos],{type:original.blob.type})});
      let alterado=false, cruzado=false, ajeno=false;
      try{
        try{await m.localizarUltimoApkDeCopia(dos.id);}catch(e){alterado=/está dañado/.test(e.message);}
        await registroApk(dos.id,{...otro,proyecto:dos.id});
        try{await m.localizarUltimoApkDeCopia(dos.id);}catch(e){cruzado=/no se puede verificar/i.test(e.message);}
        try{await m.localizarUltimoApkDeCopia(dos.fuente);}catch(e){ajeno=/no está listo/.test(e.message);}
      }finally{await registroApk(dos.id,original);}
      return {alterado,cruzado,ajeno};
    },{uno,dos});
    assert.deepEqual(casos,{alterado:true,cruzado:true,ajeno:true});
    console.log("PASS: la recuperación rechaza bytes alterados, APK de otra copia e instantáneas de solo lectura");

    await a.evaluate(async x=>archivo(x.llave,new Uint8Array(0)),dos);
    await assert.rejects(build(b,dos.id),/Falta la clave debug/);
    assert.equal(await a.evaluate(x=>globalThis.huellaApk(x.id),dos),digest);
    console.log("PASS: dos pestañas recompilan la misma copia con una sola clave y no rotan la firma si falta esa clave");
    await editor.close();
    for(const copia of [uno,dos]){
      const e=await context.newPage();
      const erroresEmu=[];
      e.on("pageerror",error=>erroresEmu.push(error.message));
      await e.addInitScript(()=>{
        const Original=window.Worker;
        globalThis.modelosPrueba=[];
        globalThis.demorado=false;
        globalThis.demorando=false;
        window.Worker=class extends Original {
          postMessage(m,...args) {
            if(m?.tipo==="android-sesion-abrir" && globalThis.demorando) {
              globalThis.demorado=true;
              return; // sesión en vuelo hasta que el usuario cierre el Worker
            }
            return super.postMessage(m,...args);
          }
          constructor(...args) {
            super(...args);
            this.addEventListener("message",({data})=>{
              if(data.tipo==="android-sesion-v1" && typeof data.consola==="string")
                globalThis.modelosPrueba.push(data.consola);
            });
          }
        };
      });
      await e.goto(url+"editor-copia.html#"+copia.id);
      await e.getByText("Compilar APK de prueba",{exact:true}).click();
      await e.getByRole("button",{name:"Probar APK anterior",exact:true}).click();
      const dialogo=e.getByRole("dialog");
      const abrir=dialogo.getByRole("button",{name:"Abrir APK",exact:true});
      if(copia===uno){
        await e.evaluate(()=>{globalThis.demorando=true;});
        await abrir.click();
        await e.waitForFunction(()=>globalThis.demorado);
        await e.keyboard.press("Escape");
        await dialogo.waitFor({state:"hidden"});
        await e.evaluate(()=>{globalThis.demorando=false;});
        await e.getByRole("button",{name:"Probar APK anterior",exact:true}).click();
      }
      await abrir.click();
      await dialogo.getByText("Android en ejecución",{exact:true}).waitFor({timeout:120000});
      const modelo=await e.evaluate(async()=>{
        const {modeloDeSalida}=await import("./vista-previa.js");
        return modeloDeSalida(globalThis.modelosPrueba.at(-1));
      });
      assert.equal(modelo.paquete,copia.pkg);
      assert.match(JSON.stringify(modelo),/Pulsos: 0/);
      const diagnostico=dialogo.getByRole("button",{name:/^Limitaciones/});
      assert.equal(await diagnostico.isVisible(),false);
      const lienzo=dialogo.locator("canvas");
      const caja=await lienzo.boundingBox();
      await lienzo.click({position:{x:caja.width/2,y:caja.height*332/640}});
      await e.waitForFunction(()=>/Pulsos: 1/.test(globalThis.modelosPrueba.at(-1)||""),null,{timeout:20000});
      if(copia===dos) {
        await diagnostico.waitFor({state:"visible"});
        await diagnostico.click();
        const causas=dialogo.getByRole("region",{name:"Limitaciones de esta sesión",exact:true});
        await causas.getByText("La app usó funciones de Android que el emulador simula parcialmente.",{exact:true}).waitFor();
        assert.doesNotMatch(await causas.textContent(),/PowerManager|getSystemService/);
        await diagnostico.click();
        await causas.waitFor({state:"hidden"});
      } else assert.equal(await diagnostico.isVisible(),false);
      await dialogo.getByRole("button",{name:"Volver al editor",exact:true}).click();
      assert.equal(await diagnostico.count(),0);
      await dialogo.waitFor({state:"hidden"});
      await e.waitForFunction(async()=>{
        const root=await navigator.storage.getDirectory();
        const base=await root.getDirectoryHandle("emuladores-temporales");
        for await(const _ of base.keys())return false;
        return true;
      });
      assert.deepEqual(erroresEmu,[]);
      await e.close();
    }
    assert.equal(await a.evaluate(x=>digest("proyecto/AndroidManifest.xml")),inicial.legacy);
    console.log("PASS: Studio usa diagnóstico compartido; servicio aproximado visible y sin mensajes de la app");
    console.log("PASS: el editor abre ambas APK de copia en el componente compartido; 0 → 1 por clic real, cancelación durante apertura y limpieza");
    // La última fase sigue un drawable real desde el inspector hasta la APK y
    // el mismo compositor de Android que utiliza el emulador de la copia.
    const contextoPng=await browser.newContext();
    await contextoPng.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
    const fixturePng=await contextoPng.newPage();
    await fixturePng.goto(url+"fixture.html");
    const {copies:[copiaPng]}=await sembrarCopias(fixturePng);
    const inicializadorPng=await contextoPng.newPage();
    await inicializadorPng.goto(url);
    await inicializadorPng.waitForFunction(()=>crossOriginIsolated && !!navigator.serviceWorker.controller);
    const pngEditor=await contextoPng.newPage();
    await pngEditor.addInitScript(()=>{
      const Original=window.Worker;
      globalThis.modelosPng=[];
      window.Worker=class extends Original {
        constructor(...args) {
          super(...args);
          this.addEventListener("message",({data})=>{
            if(data.tipo==="android-sesion-v1" && typeof data.consola==="string") modelosPng.push(data.consola);
          });
        }
      };
    });
    const png=await fixturePng.evaluate(async()=>{
      const c=document.createElement("canvas");
      c.width=c.height=6;
      const ctx=c.getContext("2d");ctx.fillStyle="#1166aa";ctx.fillRect(0,0,6,6);
      const blob=await new Promise(r=>c.toBlob(r,"image/png"));
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    const layoutPng="res/layout/main.xml", rutaPng="res/drawable/prueba_visual.png";
    await pngEditor.goto(url+"editor-copia.html#"+copiaPng.id);
    await pngEditor.getByLabel("Archivo",{exact:true}).selectOption(layoutPng);
    await pngEditor.getByRole("button",{name:"Diseño de layouts",exact:true}).click();
    const disenoPng=pngEditor.getByRole("dialog",{name:"Diseño de layouts",exact:true});
    await disenoPng.getByLabel("Componente nuevo").selectOption("ImageView");
    await disenoPng.getByRole("button",{name:"Agregar componente",exact:true}).click();
    await disenoPng.getByLabel("Propiedad del componente").selectOption("android:src");
    await disenoPng.getByLabel("Nombre del recurso PNG").fill("prueba_visual");
    await disenoPng.locator("#archivo-drawable-copia").setInputFiles({
      name:"prueba.png",mimeType:"image/png",buffer:Buffer.from(png),
    });
    await disenoPng.getByText(/PNG guardado/).waitFor();
    await disenoPng.getByRole("button",{name:"Aplicar imagen",exact:true}).click();
    await disenoPng.getByLabel("Propiedad del componente").selectOption("android:layout_marginTop");
    await disenoPng.getByRole("textbox",{name:"Margen superior del componente",exact:true}).fill("24dp");
    await disenoPng.getByRole("button",{name:"Aplicar margen superior",exact:true}).click();
    await disenoPng.getByRole("button",{name:"Volver al código",exact:true}).click();
    const xmlPng=await pngEditor.locator("#texto").inputValue();
    assert.match(xmlPng,/android:src="@drawable\/prueba_visual"/);
    assert.match(xmlPng,/android:layout_marginTop="24dp"/);
    await pngEditor.getByRole("button",{name:"Guardar",exact:true}).click();
    await pngEditor.getByText("Guardado.",{exact:true}).waitFor();
    const [fuentes]=await Promise.all([pngEditor.waitForEvent("download"),
      pngEditor.getByRole("button",{name:"Exportar proyecto guardado (.zip)",exact:true}).click()]);
    const entradas=await pngEditor.evaluate(async zip=>{
      const {normalizarEntradas,leerZip}=await import("./proyecto.js");
      return Object.fromEntries(normalizarEntradas(await leerZip(Uint8Array.from(zip)))
        .filter(e=>!e.dir).map(e=>[e.ruta,[...e.datos]]));
    },[...await readFile(await fuentes.path())]);
    assert.deepEqual(entradas[rutaPng],png);
    assert.deepEqual(entradas[layoutPng],[...Buffer.from(xmlPng)]);
    await pngEditor.getByText("Compilar APK de prueba",{exact:true}).click();
    await pngEditor.getByRole("button",{name:"Compilar",exact:true}).click();
    await pngEditor.waitForFunction(()=>document.querySelector("#estado-compilar").textContent!=="Compilando y verificando…",null,{timeout:123000});
    assert.equal(await pngEditor.locator("#estado-compilar").textContent(),"APK de prueba verificado.");
    const [descargaPng]=await Promise.all([pngEditor.waitForEvent("download"),
      pngEditor.getByRole("button",{name:"Descargar APK",exact:true}).click()]);
    const xmlEmpaquetado=execFileSync(process.env.AAPT2||"aapt2",
      ["dump","xmltree",await descargaPng.path(),"--file",layoutPng],{encoding:"utf8"});
    assert.match(xmlEmpaquetado,/layout_marginTop[^\n]*=24(?:\.0+)?dp\b/);
    console.log("PASS: aapt2 independiente confirma el margen superior de Diseño en la APK");
    const ejecutar=pngEditor.getByRole("button",{name:"Probar APK",exact:true});
    await ejecutar.click();
    const emuladorPng=pngEditor.getByRole("dialog");
    await emuladorPng.getByRole("button",{name:"Abrir APK",exact:true}).click();
    await emuladorPng.getByText("Android en ejecución",{exact:true}).waitFor({timeout:120000});
    await pngEditor.waitForFunction(async()=>{
      const {modeloDeSalida}=await import("./vista-previa.js");
      const modelo=modeloDeSalida(modelosPng.at(-1));
      const contiene=n=>n?.imagen?.pixeles?.includes("#1166aaff") ||
        (n?.hijos??[]).some(contiene);
      return contiene(modelo?.raiz);
    },null,{timeout:20000});
    await pngEditor.waitForFunction(()=>{
      const c=document.querySelector("#montaje-emulador canvas:not([hidden])");
      if (!c?.width || !c.height) return false;
      const d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;
      for(let i=0;i<d.length;i+=4) {
        if (d[i]===17 && d[i+1]===102 && d[i+2]===170 && d[i+3]===255) return true;
      }
      return false;
    },null,{timeout:20000});
    console.log("PASS: recorrido Diseño PNG, ZIP exacto, APK verificado y píxeles del drawable en ejecución");
    await emuladorPng.getByRole("button",{name:"Volver al editor",exact:true}).click();
    await emuladorPng.waitFor({state:"hidden"});
    await contextoPng.close();
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
