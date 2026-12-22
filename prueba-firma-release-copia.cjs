const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {createHash}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const {readFile,writeFile,mkdtemp,rm,realpath}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join,resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
const sha=x=>createHash("sha256").update(x).digest("hex");
const SDK_SHA="6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad";
(async()=>{
  const dist=await realpath(process.argv[2]),jdk=process.env.JAVA_HOME;
  assert(jdk,"Full JDK17 required");
  const sdk=await readFile(process.env.GOOGLE_JAR_34);
  assert.equal(sdk.length,26361808);assert.equal(sha(sdk),SDK_SHA);
  const tmp=await mkdtemp(join(tmpdir(),"apkc-release-fixture-"));
  const pass="fixture-release-only-2026",alias="fixture-release";
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
  const prefix="/apkc-studio/";
  const server=createServer(async(req,res)=>{
    const rel=new URL(req.url,"http://localhost").pathname;
    const headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp",
      "Content-Security-Policy":"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; require-trusted-types-for 'script'; trusted-types apkc-studio; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'"};
    if(rel===prefix+"fixture.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<title>Fixture release aislado</title>");
    if(rel===prefix+"fixture-sdk34.jar")return res.writeHead(200,headers).end(sdk);
    if(rel===prefix+"firma-release-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end(await readFile(join(__dirname,"firma-release-copia.mjs")));
    const path=resolve(dist,rel.slice(prefix.length)||"index.html");
    if(!rel.startsWith(prefix)||!path.startsWith(dist+sep))return res.writeHead(404).end();
    try{const bytes=await readFile(path);res.writeHead(200,{...headers,"Content-Type":mime[extname(path)]||"application/octet-stream"}).end(bytes);}
    catch{res.writeHead(404).end();}
  });
  let browser;
  try{
    const key=join(tmp,"fixture.jks"),cert=join(tmp,"fixture.der");
    execFileSync(join(jdk,"bin","keytool"),["-genkeypair","-keystore",key,"-storetype","JKS","-storepass",pass,
      "-keypass",pass,"-alias",alias,"-keyalg","RSA","-keysize","2048","-dname","CN=APKC Release Fixture,O=Local Test,C=US","-validity","365","-noprompt"],{stdio:"ignore"});
    execFileSync(join(jdk,"bin","keytool"),["-exportcert","-keystore",key,"-storepass",pass,"-alias",alias,"-file",cert],{stdio:"ignore"});
    const keyBytes=await readFile(key),expectedCert=sha(await readFile(cert));
    await new Promise(r=>server.listen(0,"127.0.0.1",r));
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const ctx=await browser.newContext(),externas=[],errores=[];
    const url="http://127.0.0.1:"+server.address().port+prefix;
    await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
    const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"fixture.html");
    const result=await p.evaluate(async ({keyBytes,pass,alias,expectedCert})=>{
      const {prepararFirmaReleaseCopia,autorizarFirmaReleaseCopia,inspeccionarClaveReleaseCopia,
        ejecutarFirmaReleaseCopia,leerArtefactoReleaseCopia}=await import("./firma-release-copia.mjs");
      const {abrirHospedadorCopia}=await import("./hospedador-copia.mjs");
      const {buildProject}=await import("./app.js");
      const {CATALOGO_SDK,crearSeleccionSdk}=await import("./catalogo-sdk.mjs");
      const root=await navigator.storage.getDirectory(),raizPrueba=await root.getDirectoryHandle("staging-release-fixture",{create:true});
      const proyectoId=crypto.randomUUID(),proyecto="/proyectos/"+proyectoId;
      const descriptor=CATALOGO_SDK.porId("google-34"),rutaSdk=CATALOGO_SDK.rutaCanonica(descriptor);
      const sdk=await(await fetch("./fixture-sdk34.jar")).arrayBuffer();
      const fingerprint=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),n=>n.toString(16).padStart(2,"0")).join("");
      if(await fingerprint(sdk)!==descriptor.sha256)throw Error("SDK digest mismatch");
      const seleccionSdk=crearSeleccionSdk({proyectoId:proyecto,descriptorId:descriptor.id,compileSdk:34,minSdk:21,targetSdk:34});
      const sdkMeta={api:34,codename:"14",ruta:rutaSdk,seleccionSdk};
      const fuente=buildProject({name:"Fixture Release",package:"com.example.releasefixture",template:"hola",minsdk:21,targetsdk:34});
      const revisionProyecto=await fingerprint(new TextEncoder().encode(JSON.stringify(fuente.files)));
      const bytesClave=new Uint8Array(keyBytes);
      const salida=[];
      async function staging(id,fn,proyectoCompleto=false){
        const stage=await raizPrueba.getDirectoryHandle(id,{create:true}),worker=abrirHospedadorCopia();
        async function padre(ruta,create){
          const parts=ruta.slice(1).split("/");let d=stage;
          for(const n of parts.slice(0,-1))d=await d.getDirectoryHandle(n,{create});
          return {d,n:parts.at(-1)};
        }
        async function escribir(ruta,bytes){const {d,n}=await padre(ruta,true);
          const h=await d.getFileHandle(n,{create:true}),w=await h.createWritable();await w.write(bytes);await w.close();}
        async function leer(ruta){const {d,n}=await padre(ruta,false),h=await d.getFileHandle(n);
          return new Uint8Array(await (await h.getFile()).arrayBuffer());}
        async function limpiarClave(ruta){
          try{const {d,n}=await padre(ruta,false);await d.removeEntry(n);}
          catch(e){if(e.name!=="NotFoundError")throw e;}
          try{await leer(ruta);throw Error("key remains");}
          catch(e){if(e.name!=="NotFoundError")throw e;}
        }
        try{
          if(proyectoCompleto){
            for(const [ruta,contenido] of Object.entries(fuente.files))await escribir(proyecto+"/"+ruta,new TextEncoder().encode(contenido));
            await escribir(rutaSdk,sdk);
          }
          let montado=false;
          return await fn({escribirClave:escribir,leer,limpiarClave,ejecutar:async argv=>{
            // The worker snapshots the OPFS tree when mounted: stage the
            // ephemeral key before first mounting/executing.
            if(!montado){await worker.enviar({tipo:"raiz",raiz:stage});
              await worker.enviar({tipo:"cwd",ruta:proyectoCompleto?proyecto:"/"});montado=true;}
            return worker.enviar({tipo:"ejecutar",argv});
          }});
        }finally{worker.cerrar();await raizPrueba.removeEntry(id,{recursive:true});}
      }
      const idInspección=crypto.randomUUID();
      const inspección=await staging(idInspección,a=>inspeccionarClaveReleaseCopia({...a,idBuild:idInspección,clave:bytesClave,storepass:pass}));
      if(inspección.identidades[0]?.sha256!==expectedCert||inspección.identidades[0]?.alias!==alias)throw Error("selected cert mismatch");
      // A user-confirmed request for a different certificate must stop before
      // signing, even when the JKS file itself still matches the preview.
      const idErroneo=crypto.randomUUID(),certErroneo=expectedCert==="00".repeat(32)?"11".repeat(32):"00".repeat(32);
      const planErroneo=prepararFirmaReleaseCopia({proyectoId,idBuild:idErroneo,revisionProyecto,sdk:sdkMeta,
        formato:"apk",alias,certificadoSha256:certErroneo,keystoreSha256:inspección.keystoreSha256});
      let rechazado=false;
      try{await staging(idErroneo,a=>ejecutarFirmaReleaseCopia(planErroneo,autorizarFirmaReleaseCopia(planErroneo,{confirmado:true}),
        {...a,clave:bytesClave,storepass:pass}),true);}
      catch(e){rechazado=e.message.includes("(clave)")&&!e.message.includes(pass);}
      if(!rechazado)throw Error("wrong certificate not rejected safely");
      for(const formato of ["apk","aab"]){
        const idBuild=crypto.randomUUID();
        const plan=prepararFirmaReleaseCopia({proyectoId,idBuild,revisionProyecto,sdk:sdkMeta,formato,alias,
          certificadoSha256:expectedCert,keystoreSha256:inspección.keystoreSha256});
        try{autorizarFirmaReleaseCopia(plan);throw Error("consent not required");}
        catch(e){if(!e.message.includes("Confirma"))throw e;}
        const permiso=autorizarFirmaReleaseCopia(plan,{confirmado:true});
        const artefacto=await staging(idBuild,a=>ejecutarFirmaReleaseCopia(plan,permiso,{...a,clave:bytesClave,storepass:pass}),true);
        try{autorizarFirmaReleaseCopia(plan,{confirmado:true});throw Error("consent reusable");}
        catch(e){if(!e.message.includes("Confirma"))throw e;}
        const bytes=await leerArtefactoReleaseCopia(artefacto,proyectoId);
        let ajeno=false;try{await leerArtefactoReleaseCopia(artefacto,crypto.randomUUID());}catch{ajeno=true;}
        if(!ajeno)throw Error("foreign artifact accepted");
        salida.push({artefacto,bytes:[...bytes],plan});
      }
      for await(const _ of raizPrueba.values())throw Error("staging not empty");
      return {salida,inspección,proyectoId};
    },{keyBytes:[...keyBytes],pass,alias,expectedCert});
    assert.equal(result.salida.length,2);assert(!JSON.stringify(result.inspección).includes(pass));
    const ids=result.salida.map(x=>x.artefacto.idBuild);assert.notEqual(...ids);
    for(const {artefacto,bytes,plan} of result.salida){
      assert.equal(artefacto.proyectoId,result.proyectoId);assert.equal(artefacto.certificadoSha256,expectedCert);
      assert(!artefacto.referencia.ruta.endsWith("ultimo.apk"));assert(!JSON.stringify(plan).includes(pass));
      const b=Buffer.from(bytes),ruta=join(tmp,"fixture."+artefacto.formato);await writeFile(ruta,b);
      assert.equal(sha(b),artefacto.referencia.sha256);
      if(artefacto.formato==="apk"){
        const ver=execFileSync(process.env.APKSIGNER||"apksigner",["verify","--verbose","--print-certs",ruta],{encoding:"utf8"});
        assert.match(ver,/Verified using v2 scheme.*: true/);assert.match(ver,new RegExp(expectedCert,"i"));
        const badging=execFileSync(process.env.AAPT2||"aapt2",["dump","badging",ruta],{encoding:"utf8"});
        assert.match(badging,/package: name='com\.example\.releasefixture'/);
      }else{
        const ver=execFileSync(join(jdk,"bin","jarsigner"),["-verify","-verbose","-certs",ruta],{encoding:"utf8"});
        assert.match(ver,/jar verified\./i);
        const listado=execFileSync(join(jdk,"bin","jar"),["tf",ruta],{encoding:"utf8"});
        assert.match(listado,/BundleConfig\.pb/);assert.match(listado,/base\/manifest\/AndroidManifest\.xml/);
        assert.match(listado,/base\/dex\/classes.dex/);
        const certs=execFileSync(join(jdk,"bin","keytool"),["-printcert","-jarfile",ruta],{encoding:"utf8"});
        const huellaColon=expectedCert.match(/../g).join(":");
        assert.match(certs,new RegExp(huellaColon,"i"));
      }
      console.log("A7.4 RELEASE "+artefacto.formato.toUpperCase()+" verified selected cert",expectedCert,"artifact",artefacto.referencia.sha256);
    }
    assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
    console.log("PASS A7.4: real pinned browser APK/AAB signing with distinct release operation and ephemeral fixture key; external verification");
  }finally{await browser?.close();server.close();await rm(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
