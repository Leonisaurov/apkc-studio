const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,writeFile,mkdtemp,rm}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {resolve,extname,sep,join}=require("node:path");
const {execFileSync}=require("node:child_process");
const playwright=require("playwright");
const motor=process.env.APKC_BROWSER||"chromium";
const tipoNavegador=playwright[motor];
if(!["chromium","firefox","webkit"].includes(motor)||typeof tipoNavegador?.launch!=="function")
  throw new Error("APKC_BROWSER debe ser chromium, firefox o webkit; recibido: "+motor);
const prefijo="/apkc-studio/";

(async()=>{
  const dist=await realpath(process.argv[2]);
  const jar=await readFile(process.env.GOOGLE_JAR_34);
  assert.equal(jar.length,26361808);
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",
    ".json":"application/json",".wasm":"application/wasm",".css":"text/css",
    ".webmanifest":"application/manifest+json"};
  let origenSinRed=false, conexionesSinRed=0;
  const server=createServer(async(req,res)=>{
    if(origenSinRed){conexionesSinRed++;req.socket.destroy();return;}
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
  let browser,context,perfil;
  try{
    if(motor==="webkit"){
      // WebKit de Playwright no habilita OPFS en un BrowserContext efímero. Un perfil nuevo
      // y desechable conserva el origin localhost seguro y evita reutilizar datos entre gates.
      perfil=await mkdtemp(join(tmpdir(),"apkc-copia-webkit-"));
      context=await tipoNavegador.launchPersistentContext(perfil,{headless:true});
    }else{
      browser=await tipoNavegador.launch({executablePath:motor==="chromium"?(process.env.CHROME||undefined):undefined});
      context=await browser.newContext();
    }
    const url="http://127.0.0.1:"+server.address().port+prefijo;
    // Los Object URL del propio origen no son peticiones de red. WebKit puede
    // presentar la descarga blob al interceptor: permitir solo ese origen
    // sin abrir ninguna ruta HTTP ajena al sitio.
    const origen=new URL(url).origin;
    await context.route("**/*",r=>{
      const direccion=r.request().url();
      const u=new URL(direccion);
      return direccion.startsWith(url)||(u.protocol==="blob:"&&u.origin===origen)
        ?r.continue():r.abort();
    });
    const a=await context.newPage(), b=await context.newPage();
    await Promise.all([a.goto(url+"fixture.html"),b.goto(url+"fixture.html")]);
    const capacidad=await a.evaluate(()=>({seguro:isSecureContext,aislado:crossOriginIsolated,
      opfs:typeof navigator.storage?.getDirectory,bloqueos:typeof navigator.locks?.request,
      idb:typeof indexedDB}));
    if(capacidad.opfs!=="function" || capacidad.bloqueos!=="function" || capacidad.idb==="undefined"){
      assert.equal(capacidad.seguro,true,"fixture de capacidad requiere origen seguro");
      assert.equal(capacidad.aislado,true,"fixture de capacidad requiere COOP/COEP");
      assert.equal(motor,"webkit","Chromium/Firefox deben ofrecer las primitivas de copia");
      const p=await context.newPage();
      await p.addInitScript(()=>{
        globalThis.registrosCopiasAbiertos=[];
        if(typeof IDBFactory==="undefined")return;
        const abrir=IDBFactory.prototype.open;
        IDBFactory.prototype.open=function(nombre,...args){
          if(String(nombre).includes("copias-proyecto")||String(nombre).includes("proyectos-editables"))
            globalThis.registrosCopiasAbiertos.push(nombre);
          return abrir.call(this,nombre,...args);
        };
      });
      await p.goto(url+"index.html").catch(()=>{});
      await p.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker.controller,null,{timeout:60000});
      await p.getByRole("button",{name:"Copias guardadas…",exact:true}).click();
      await p.getByText("Este navegador no ofrece el almacenamiento local (OPFS)",{exact:false}).waitFor();
      assert.equal(await p.locator("#copias-revisar").isDisabled(),true);
      assert.equal(await p.locator("#copias-confirmar").isDisabled(),true);
      assert.deepEqual(await p.evaluate(()=>globalThis.registrosCopiasAbiertos),[]);
      await p.goto(url+"editor-copia.html#abcdefde-abcd-4abc-8abc-000000000012");
      await p.getByText("Este navegador no ofrece el almacenamiento local (OPFS) o IndexedDB",{exact:false}).waitFor();
      assert.equal(await p.locator("#vista").isHidden(),true);
      assert.deepEqual(await p.evaluate(()=>globalThis.registrosCopiasAbiertos),[]);
      console.log("WEBKIT_COPY_FEATURE=UNSUPPORTED "+JSON.stringify(capacidad));
      console.log("PASS: el guard de capacidad impide publicar o abrir copias; NO se calificó compilar/HotSwap.");
      process.exitCode=77;
      return;
    }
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
          const {files}=buildProject({name:"Copia "+app,package:pkg,template:"contador",minsdk:String(minSdk),targetsdk:String(targetSdk),button:true});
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
    assert.deepEqual(despues.result.map(x=>x.apk),res.map(x=>x.referencia.sha256));
    assert.notEqual(despues.result[0].key,despues.result[1].key);
    assert.notEqual(res[0].referencia.sha256,res[1].referencia.sha256);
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
      await archivo("proyectos/"+x.id+"/src/com/copia/uno/MainActivity.java","ESTO NO ES JAVA");
    },uno);
    const antesFuenteInvalida=await a.evaluate(async x=>{
      const fila=await registroApk(x.id);
      return {publicacion:fila.publicacion,sha256:await huellaApk(x.id),bytes:fila.blob.size};
    },uno);
    const leerPublicacion=async id=>a.evaluate(async id=>{
      const m=await import("./build-copia-opfs.mjs");
      const referencia=await m.localizarUltimoApkDeCopia(id);
      const archivo=await m.leerApkCompiladoDeCopia(id,referencia);
      const bytes=await archivo.arrayBuffer();
      return {bytes:bytes.byteLength,sha256:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
        v=>v.toString(16).padStart(2,"0")).join("")};
    },id);
    await assert.rejects(build(a,uno.id),/no compiló/);
    await a.evaluate(async x=>{
      const {buildProject}=await import("./app.js");
      const fuente=buildProject({name:"Copia uno",package:x.pkg,template:"contador",minsdk:String(x.minSdk),
        targetsdk:String(x.targetSdk),button:true}).files["src/com/copia/uno/MainActivity.java"];
      if(typeof fuente!=="string"||!fuente.includes("pulsos = pulsos + 1;"))
        throw Error("No se pudo restaurar la fuente válida del fixture.");
      await archivo("proyectos/"+x.id+"/src/com/copia/uno/MainActivity.java",fuente);
    },uno);
    assert.deepEqual(await leerPublicacion(uno.id),{bytes:antesFuenteInvalida.bytes,sha256:antesFuenteInvalida.sha256},
      "ordinary invalid source made the previous signed APK unavailable for download");
    for(const [n,condicion] of [["and","false && 1"],["or","true || 1"]]){
      const puesta=await a.evaluate(async({x,condicion,n})=>{
        const {buildProject}=await import("./app.js");
        const fuente=buildProject({name:"Copia uno",package:x.pkg,template:"contador",minsdk:String(x.minSdk),
          targetsdk:String(x.targetSdk),button:true}).files["src/com/copia/uno/MainActivity.java"];
        const cierre=fuente.lastIndexOf("}");
        if(cierre<0)throw Error("MainActivity sin cierre de clase.");
        const invalida=fuente.slice(0,cierre)+`\n  void comprobacionInvalida${n}() { if (${condicion}) { } }\n`+fuente.slice(cierre);
        await archivo("proyectos/"+x.id+"/src/com/copia/uno/MainActivity.java",invalida);
        return invalida;
      },{x:uno,condicion,n});
      assert.ok(puesta.includes(condicion),`no se insertó la condición ${condicion}`);
      await assert.rejects(build(a,uno.id),/no compiló/);
      const conservada=await a.evaluate(async x=>{const fila=await registroApk(x.id);return {
        publicacion:fila.publicacion,sha256:await huellaApk(x.id),bytes:fila.blob.size};},uno);
      assert.deepEqual(conservada,antesFuenteInvalida,`${condicion} reemplazó el APK firmado anterior`);
      assert.deepEqual(await leerPublicacion(uno.id),{bytes:antesFuenteInvalida.bytes,sha256:antesFuenteInvalida.sha256},
        `${condicion} dejó de ofrecer exactamente el APK firmado anterior`);
    }
    console.log("PASS: ESTO NO ES JAVA, false && 1 y true || 1 fallan sin sustituir publicación ni bytes del APK anterior");
    await a.evaluate(async x=>{
      const {buildProject}=await import("./app.js");
      const fuente=buildProject({name:"Copia uno",package:x.pkg,template:"contador",minsdk:String(x.minSdk),
        targetsdk:String(x.targetSdk),button:true}).files["src/com/copia/uno/MainActivity.java"];
      const cierre=fuente.lastIndexOf("}");
      const valida=fuente.slice(0,cierre)+"\n  int reparadaTrasError() { return 7; }\n"+fuente.slice(cierre);
      await archivo("proyectos/"+x.id+"/src/com/copia/uno/MainActivity.java",valida);
    },uno);
    const despuesFuenteValida=await build(a,uno.id);
    assert.notEqual(despuesFuenteValida.referencia.sha256,antesFuenteInvalida.sha256);
    assert.deepEqual(await a.evaluate(async x=>({publicacion:(await registroApk(x.id)).publicacion,
      sha256:await huellaApk(x.id)}),uno),{publicacion:despuesFuenteValida.referencia.publicacion,sha256:despuesFuenteValida.referencia.sha256});
    assert.deepEqual(await leerPublicacion(uno.id),{bytes:despuesFuenteValida.referencia.bytes,sha256:despuesFuenteValida.referencia.sha256},
      "valid replacement is not readable through the same verified APK path used for download");
    res[0]=despuesFuenteValida;
    console.log("PASS: fuente válida posterior publica un APK nuevo tras conservar íntegro el firmado anterior");
    await a.evaluate(async()=>{ const {sdk,jar}=fixtureJar; const copia=jar.slice(0);new Uint8Array(copia)[100]^=1;await archivo(sdk,copia); });
    await assert.rejects(build(a,dos.id),/JAR no coincide/);
    assert.deepEqual(await a.evaluate(async copias=>Promise.all(copias.map(x=>huellaApk(x.id))),[uno,dos]),
      res.map(x=>x.referencia.sha256));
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
    assert.notEqual(rehecho.referencia.sha256,res[1].referencia.sha256);
    assert.notEqual(rehecho.referencia.solicitud,res[1].referencia.solicitud);
    assert.equal(otraPestana.referencia.solicitud,rehecho.referencia.solicitud);
    assert.deepEqual(await a.evaluate(async copias=>Promise.all(copias.map(x=>digest(x.llave))),[uno,dos]),
      despues.result.map(x=>x.key));
    const apks=await a.evaluate(async copias=>Promise.all(copias.map(x=>huellaApk(x.id))),[uno,dos]);
    assert.equal(apks[0],res[0].referencia.sha256);
    assert.ok([rehecho.referencia.sha256,otraPestana.referencia.sha256].includes(apks[1]));
    console.log("Prueba del editor real: abriendo enlace directo antes del Service Worker.");
    const editor=await context.newPage();
    const errores=[],prematuros=[];
    editor.on("console",m=>{if(m.text().startsWith("APKC ARRANQUE PREMATURO "))prematuros.push(m.text());});
    await editor.addInitScript(()=>{
      const enAislamiento=()=>document.documentElement?.classList.contains("apkc-aislando")&&!crossOriginIsolated;
      const registrar=nombre=>{if(enAislamiento())console.warn("APKC ARRANQUE PREMATURO "+nombre);};
      const WorkerReal=globalThis.Worker;
      if(WorkerReal)globalThis.Worker=new Proxy(WorkerReal,{construct(t,args,n){
        if(String(args[0]).includes("hospedador.js"))registrar("hospedador.js");
        return Reflect.construct(t,args,n);
      }});
      const fetchReal=globalThis.fetch;
      globalThis.fetch=function(recurso,...resto){
        const ruta=String(recurso?.url??recurso);
        if(/(?:android-stub\.json|android-jar-info)(?:\?|$)/.test(ruta))registrar(ruta);
        return fetchReal.call(this,recurso,...resto);
      };
    });
    editor.on("pageerror",e=>{errores.push(e.message);console.error("editor pageerror:",editor.url().split("#")[0],e.message);});
    editor.on("requestfailed",r=>{
      const u=new URL(r.url());
      if(u.origin===origen)console.error("editor requestfailed:",u.protocol,u.pathname,r.failure()?.errorText);
    });
    const rutaEditor=url+"editor-copia.html#"+dos.id;
    await editor.goto(rutaEditor);
    await editor.getByText("Compilar APK de prueba",{exact:true}).click();
    await editor.getByText(/Abre APKC Studio desde el enlace/).waitFor();
    assert.ok(await editor.getByRole("button",{name:"Compilar",exact:true}).isDisabled());
    // El aviso de aislamiento se publica antes de que termine la recuperación
    // asíncrona del Blob IDB. No cancelar ese trabajo con la próxima navegación.
    await editor.getByText("Último APK verificado guardado en este navegador.",{exact:true}).waitFor({timeout:60000});
    assert.ok(await editor.getByRole("button",{name:"Descargar APK anterior",exact:true}).isVisible());
    assert.deepEqual(errores,[],"La apertura sin SW debe recuperar el APK sin errores.");
    console.log("Prueba del editor real: APK anterior recuperado sin SW; arrancando el Service Worker de Studio.");
    await editor.goto(url);
    await editor.waitForFunction(()=>crossOriginIsolated && !!navigator.serviceWorker.controller &&
      !document.documentElement.classList.contains("apkc-aislando") &&
      document.getElementById("aislacion")?.textContent==="sí" &&
      document.getElementById("fichero-abierto")?.textContent==="AndroidManifest.xml" &&
      !document.getElementById("estado-jar-sdk")?.textContent.includes("mirando si el servidor"),null,{timeout:60000});
    assert.deepEqual(errores,[],"No debe haber errores de arranque durante la transición del SW.");
    assert.deepEqual(prematuros,[],"No empezar OPFS ni consultas al SDK en el documento que se va a recargar.");
    console.log("Prueba del editor real: Service Worker controla la subruta y Studio terminó de abrir el proyecto/consultar SDK; sin arranque prematuro.");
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
    assert.equal(digest,await a.evaluate(x=>globalThis.huellaApk(x.id),dos));
    assert.deepEqual(errores,[]);
    await campo.fill(xml);
    assert.ok(await editor.getByRole("button",{name:"Descargar APK anterior",exact:true}).isVisible());
    await editor.getByRole("button",{name:"Guardar",exact:true}).click();
    await editor.getByText("Guardado.",{exact:true}).waitFor();
    assert.ok(await editor.getByRole("button",{name:"Descargar APK anterior",exact:true}).isVisible());
    console.log("PASS: editor real en subruta con CSP del Service Worker, guardado requerido y descarga de APK");
    const verificadas=await a.evaluate(async x=>{
      const etapas=[];
      const paso=async(nombre,operacion)=>{
        try{const valor=await operacion();etapas.push(nombre);return valor;}
        catch(error){
          throw new Error(`IndexedDB/OPFS ${nombre} falló después de [${etapas.join(" → ")}]: ${error?.name||"Error"}: ${error?.message||error}`);
        }
      };
      const m=await import("./build-copia-opfs.mjs");
      const ref=await paso("localizar publicación inicial",()=>m.localizarUltimoApkDeCopia(x.id));
      const blob=await paso("leer Blob verificado",()=>m.leerApkCompiladoDeCopia(x.id,ref));
      const filaOriginal=await paso("leer fila IDB original",()=>registroApk(x.id));
      // Restaurar después de la sustitución exige una copia independiente: Firefox
      // invalida el Blob de la fila anterior incluso si se conserva el objeto JS.
      const original={...filaOriginal,blob:new Blob([await paso("copiar Blob original",()=>filaOriginal.blob.arrayBuffer())],{type:filaOriginal.blob.type})};
      const publicacionOriginal=original.publicacion;
      const huellaOriginal=await paso("huella original",async()=>crypto.subtle.digest("SHA-256",await original.blob.arrayBuffer()));
      try{
        // Un reemplazo posterior no altera el Blob ya verificado y exportado.
        await paso("escribir publicación de reemplazo",()=>registroApk(x.id,{...original,publicacion:crypto.randomUUID()}));
        let stale=false;
        try{await paso("rechazar referencia obsoleta",()=>m.leerApkCompiladoDeCopia(x.id,ref));}
        catch(e){stale=/reemplazó/.test(e.message);}
        const hash=await paso("calcular SHA-256 del Blob",async()=>crypto.subtle.digest("SHA-256",await blob.arrayBuffer()));
        return {stale,digest:Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("")};
      }finally{
        await paso("restaurar fila IDB original",()=>registroApk(x.id,original));
        const restaurada=await paso("releer fila restaurada",()=>registroApk(x.id));
        const huellaRestaurada=await paso("huella restaurada",async()=>crypto.subtle.digest("SHA-256",await restaurada.blob.arrayBuffer()));
        if(restaurada.publicacion!==publicacionOriginal ||
           new Uint8Array(huellaOriginal).some((v,i)=>v!==new Uint8Array(huellaRestaurada)[i]))
          throw Error("La restauración no conservó publicación y bytes.");
      }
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

    // Cortar físicamente toda respuesta del origen, sin desactivar el motor SW.
    // Playwright Firefox puede bloquear toda navegación con setOffline(true)
    // antes del evento fetch; este corte real obliga al SW a recurrir al shell.
    const portadaAntes=await editor.evaluate(async()=>{
      const r=await caches.match(new URL("index.html",location.href));
      return r&&(await r.clone().text()).includes("<title>apkc studio");
    });
    assert.equal(portadaAntes,true,"el editor no sobrescribe la portada en Cache");
    origenSinRed=true;
    await editor.reload();
    await editor.getByText("Compilar APK de prueba",{exact:true}).click();
    await editor.getByText("Último APK verificado guardado en este navegador.",{exact:true}).waitFor();
    assert.equal(editor.workers().length,0);
    const [offline]=await Promise.all([editor.waitForEvent("download"),
      editor.getByRole("button",{name:"Descargar APK anterior",exact:true}).click()]);
    assert.deepEqual(await readFile(await offline.path()),bytes);
    // La portada y el editor deben seguir siendo documentos distintos, no solo
    // cargar alguna página HTML desde Cache. Ninguna respuesta del origen sirve.
    const portada=await context.newPage();
    try {
      await portada.goto(url+"index.html");
      await portada.locator("#titulo-proyecto").waitFor();
      assert.match(await portada.title(),/apkc studio/i);
      assert.doesNotMatch(await portada.title(),/^(Proyecto editable|Copia guardada)/);
      assert.equal(await portada.evaluate(()=>crossOriginIsolated&&!!navigator.serviceWorker.controller),true);
      assert.ok(conexionesSinRed>0,"se cortaron peticiones reales al origen");
    } finally { await portada.close(); origenSinRed=false; }
    console.log("PASS: origen sin red, APK anterior exacto sin compilador y portada independiente");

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
      // Los dos registros se usan como fixtures después de reemplazar una fila.
      // Conserva sus bytes fuera de IndexedDB antes de inyectar la corrupción.
      const instantanea=async id=>{
        const fila=await registroApk(id);
        return {...fila,blob:new Blob([await fila.blob.arrayBuffer()],{type:fila.blob.type})};
      };
      const original=await instantanea(dos.id), otro=await instantanea(uno.id);
      const datos=new Uint8Array(await original.blob.arrayBuffer());datos[0]^=1;
      await registroApk(dos.id,{...original,blob:new Blob([datos],{type:original.blob.type})});
      let alterado=false, cruzado=false, ajeno=false;
      try{
        try{await m.localizarUltimoApkDeCopia(dos.id);}catch(e){alterado=/está dañado/.test(e.message);}
        await registroApk(dos.id,{...otro,proyecto:dos.id});
        try{await m.localizarUltimoApkDeCopia(dos.id);}catch(e){cruzado=/no se puede verificar/i.test(e.message);}
        try{await m.localizarUltimoApkDeCopia(dos.fuente);}catch(e){ajeno=/no está listo/.test(e.message);}
      }finally{
        await registroApk(dos.id,original);
        const restaurada=await registroApk(dos.id);
        if(restaurada.publicacion!==original.publicacion ||
           await globalThis.huellaApk(dos.id)!==original.sha256)
          throw Error("No se restauró el APK original tras las pruebas de corrupción.");
      }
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
        globalThis.leasesPrueba=[];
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
              if(data.tipo==="android-sesion-v1" && typeof data.consola==="string") {
                globalThis.modelosPrueba.push(data.consola);
                if(data.lease)globalThis.leasesPrueba.push(data.lease);
              }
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
      const lienzo=dialogo.locator("canvas");
      const caja=await lienzo.boundingBox();
      await lienzo.click({position:{x:caja.width/2,y:caja.height*332/640}});
      await e.waitForFunction(()=>/Pulsos: 1/.test(globalThis.modelosPrueba.at(-1)||""),null,{timeout:20000});
      if(copia===uno){
        for(let n=2;n<=5;n++) {
          await lienzo.click({position:{x:caja.width/2,y:caja.height*332/640}});
          await e.waitForFunction(valor=>(globalThis.modelosPrueba.at(-1)||"").includes("Pulsos: "+valor),n,{timeout:20000});
        }
        const sesionInicial=await e.evaluate(()=>globalThis.leasesPrueba.at(-1));
        const fuentePage=await context.newPage();
        await fuentePage.goto(url+"editor-copia.html#"+uno.id);
        await fuentePage.locator("#archivos").selectOption("src/com/copia/uno/MainActivity.java");
        try {
          await fuentePage.waitForFunction(()=>document.getElementById("texto")?.value.includes("pulsos = pulsos + 1;"),null,{timeout:15000});
        } catch(error) {
          const diagnostico=await fuentePage.evaluate(()=>({url:location.href,
            archivo:document.getElementById("archivos")?.value,
            estado:document.getElementById("estado")?.textContent,
            texto:document.getElementById("texto")?.value?.slice(0,1200),
            error:document.getElementById("error")?.textContent,
          }));
          throw new Error("La fuente del contador no se cargó en la copia: "+JSON.stringify(diagnostico),{cause:error});
        }
        const cajaFuente=fuentePage.locator("#texto");
        const cambiarFuente=async(incrementoAnterior,incrementoNuevo)=>{
          const antes=await cajaFuente.inputValue();
          assert.ok(antes.includes("pulsos = pulsos + "+incrementoAnterior+";"));
          const nuevo=antes.replace("pulsos = pulsos + "+incrementoAnterior+";",
            "pulsos = pulsos + "+incrementoNuevo+";");
          await fuentePage.evaluate(()=>{
            globalThis.eventosFuente=[];
            const texto=document.getElementById("texto");
            for(const tipo of ["beforeinput","input","change"]) {
              texto.addEventListener(tipo,e=>globalThis.eventosFuente.push({tipo,confiable:e.isTrusted,valor:texto.value.slice(-180)}),{once:true});
            }
          });
          await fuentePage.bringToFront();
          await cajaFuente.fill(nuevo);
          try {
            await fuentePage.locator("#guardar:not([disabled])").waitFor({timeout:10000});
          } catch(error) {
            const diagnostico=await fuentePage.evaluate(()=>({estado:document.getElementById("estado")?.textContent,
              readOnly:document.getElementById("texto")?.readOnly,
              texto:document.getElementById("texto")?.value?.slice(-200),
              archivo:document.getElementById("archivos")?.value,
              eventos:globalThis.eventosFuente,
              guardar:document.getElementById("guardar")?.disabled,
              foco:document.activeElement?.id,visible:document.visibilityState}));
            throw new Error("No se habilitó guardar al cambiar fuente: "+JSON.stringify(diagnostico),{cause:error});
          }
          await fuentePage.locator("#guardar").click();
          await fuentePage.locator("#estado").getByText("Guardado.",{exact:true}).waitFor();
        };
        const hotSwap=async(incrementoAnterior,incrementoNuevo,esperadoAntes,esperadoDespues)=>{
          await cambiarFuente(incrementoAnterior,incrementoNuevo);
          await dialogo.getByRole("button",{name:"Compilar cambios guardados",exact:true}).click();
          await e.locator("#estado-compilar").getByText("APK de prueba verificado.",{exact:true}).waitFor({timeout:120000});
          await dialogo.getByRole("button",{name:"Cargar métodos del último APK",exact:true}).click();
          const selector=dialogo.getByLabel("Firma del método para HotSwap");
          await selector.locator("option").nth(1).waitFor({state:"attached"});
          const firmas=await selector.locator("option").evaluateAll(opciones=>opciones.map(x=>x.value).filter(Boolean));
          const firma=firmas.find(x=>x.endsWith("MainActivity$1;/onClick(Landroid/view/View;)V"));
          assert.ok(firma,"No se encontró el listener real de MainActivity en el DEX: "+JSON.stringify(firmas));
          await selector.selectOption(firma);
          await dialogo.getByRole("button",{name:"Intercambiar método en ejecución",exact:true}).click();
          await dialogo.getByText("HotSwap aplicado en la sesión abierta.",{exact:true}).waitFor({timeout:30000});
          const durante=await e.evaluate(()=>({lease:globalThis.leasesPrueba.at(-1),texto:globalThis.modelosPrueba.at(-1)||""}));
          assert.equal(durante.lease?.sesion,sesionInicial?.sesion);
          assert.equal(durante.lease?.instancia,sesionInicial?.instancia);
          assert.ok(durante.texto.includes("Pulsos: "+esperadoAntes),durante.texto);
          const cajaVigente=await lienzo.boundingBox();
          await lienzo.click({position:{x:cajaVigente.width/2,y:cajaVigente.height*332/640}});
          await e.waitForFunction(valor=>(globalThis.modelosPrueba.at(-1)||"").includes("Pulsos: "+valor),
            esperadoDespues,{timeout:30000});
        };
        await hotSwap(1,2,5,7);
        await hotSwap(2,7,7,14);
        await fuentePage.close();
      }
      await dialogo.getByRole("button",{name:"Volver al editor",exact:true}).click();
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
    console.log("PASS: "+motor+" abre ambas APK de copia; HotSwap real conserva estado 5 → 7 → 14, además del clic 0 → 1, cancelación y limpieza");
    // Regresión del editor clásico: el módulo puede exponer abrir() antes de
    // restaurar la lista de pestañas. Solicitar el fichero inmediatamente,
    // sin esperar el árbol ni volver a abrirlo si falla. Usa OPFS y SW reales.
    const notaLegacy="/proyecto/res/nota-arranque.txt";
    await a.evaluate(ruta=>archivo(ruta.slice(1),"inicio\n"),notaLegacy);
    const legacyA=await context.newPage(), legacyB=await context.newPage();
    try{
      const abrirAlArrancar=async p=>{
        await p.goto(url+"index.html",{waitUntil:"commit"});
        await p.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker.controller&&
          typeof abrir==="function"&&!!document.getElementById("codigo"),null,{polling:10,timeout:60000});
        return p.evaluate(async ruta=>{
          const antes={aislacion:document.getElementById("aislacion").textContent,
            activa:DOCUMENTOS.activa};
          const abierta=await abrir(ruta);
          return {antes,abierta,activa:DOCUMENTOS.activa,texto:document.getElementById("codigo").value};
        },notaLegacy);
      };
      for(const p of [legacyA,legacyB]){
        const r=await abrirAlArrancar(p);
        assert.equal(r.abierta,true,JSON.stringify(r));
        assert.equal(r.activa,notaLegacy,JSON.stringify(r));
        assert.equal(r.texto,"inicio\n",JSON.stringify(r));
        console.log("Apertura en arranque "+motor+": "+JSON.stringify(r));
      }
      const teclear=async(p,texto,guardarAhora=true)=>{
        await p.bringToFront();
        await p.evaluate(async({texto,guardarAhora})=>{
          const area=document.getElementById("codigo");
          area.value=texto;
          area.dispatchEvent(new Event("input",{bubbles:true}));
          if(guardarAhora)await guardar();
        },{texto,guardarAhora});
      };
      const esperarTexto=(p,texto)=>p.waitForFunction(esperado=>
        document.getElementById("codigo").value===esperado, texto);
      await teclear(legacyA,"desde A\n");
      await esperarTexto(legacyB,"desde A\n");
      await teclear(legacyB,"desde B\n");
      await esperarTexto(legacyA,"desde B\n");
      await teclear(legacyA,"local A\n",false);
      await teclear(legacyB,"remoto B\n");
      await legacyA.waitForFunction(()=>!document.getElementById("conflicto-aviso").hidden);
      await legacyA.bringToFront();
      await legacyA.locator("#conflicto-remoto").click();
      await esperarTexto(legacyA,"remoto B\n");
      assert.equal(await legacyA.locator("#conflicto-aviso").isHidden(),true);
      const disco=await a.evaluate(async ruta=>new TextDecoder().decode(await archivo(ruta.slice(1))),notaLegacy);
      assert.equal(disco,"remoto B\n");
      assert.equal(await a.evaluate(()=>digest("proyecto/AndroidManifest.xml")),inicial.legacy);
      console.log("PASS: "+motor+" arranque clásico sin perder apertura; edición A → B → A, conflicto y elección remota verificados en OPFS");
    }finally{await legacyA.close();await legacyB.close();}
  }finally{await context?.close();await browser?.close();if(perfil)await rm(perfil,{recursive:true,force:true});await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
