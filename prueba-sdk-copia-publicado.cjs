// Aceptación del flujo real: instalar el SDK AOSP del sitio desde Studio,
// guardar una copia UUID, compilarla y descargar un APK sin sembrar el catálogo.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,mkdtemp,rm}=require("node:fs/promises");
const {resolve,extname,sep,join}=require("node:path");
const {tmpdir}=require("node:os");
const {createHash}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const playwright=require("playwright");
const motor=process.env.APKC_BROWSER||"chromium";
const tipoNavegador=playwright[motor];
if(!["chromium","firefox","webkit"].includes(motor))throw Error("Motor no admitido: "+motor);
const sha="520e51f40735aef6864404382b28b2a0e718e1b6dde1a14ee18e9819fd0c6ae1";
const descriptor="apkc-34-pages-generics-52639926821";
const pkg="com.example.publicadosdk";
const hash=b=>createHash("sha256").update(b).digest("hex");
(async()=>{
  const dist=await realpath(process.argv[2]);
  const jar=await readFile(join(dist,"android-stub-34.jar"));
  assert.equal(jar.length,3089587);
  assert.equal(hash(jar),sha);
  const meta=JSON.parse(await readFile(join(dist,"android-stub.json"),"utf8"));
  assert.equal(meta.sha256,sha);
  assert.equal(meta.bytes,jar.length);
  assert.equal(meta.version,34);
  const prefijo="/apkc-studio/";
  const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",
    ".css":"text/css",".json":"application/json",".wasm":"application/wasm",
    ".jar":"application/java-archive",".webmanifest":"application/manifest+json"};
  const server=createServer(async(req,res)=>{
    const u=new URL(req.url,"http://localhost");
    if(!u.pathname.startsWith(prefijo))return res.writeHead(404).end();
    const fichero=resolve(dist,u.pathname.slice(prefijo.length)||"index.html");
    if(!fichero.startsWith(dist+sep))return res.writeHead(403).end();
    try{
      const bytes=await readFile(fichero);
      res.writeHead(200,{"Content-Type":mime[extname(fichero)]||"application/octet-stream"});
      res.end(bytes);
    }catch{if(!res.headersSent)res.writeHead(404);res.end();}
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser,context,perfil;
  try{
    if(motor==="webkit"){
      perfil=await mkdtemp(join(tmpdir(),"apkc-sdk-publicado-"));
      context=await tipoNavegador.launchPersistentContext(perfil,{headless:true,acceptDownloads:true});
    }else{
      browser=await tipoNavegador.launch({executablePath:motor==="chromium"?(process.env.CHROME||undefined):undefined});
      context=await browser.newContext({acceptDownloads:true});
    }
    const url="http://127.0.0.1:"+server.address().port+prefijo,origen=new URL(url).origin;
    await context.route("**/*",r=>{
      const direccion=r.request().url(),u=new URL(direccion);
      return direccion.startsWith(url)||(u.protocol==="blob:"&&u.origin===origen)?r.continue():r.abort();
    });
    const p=await context.newPage(),errores=[];
    p.on("pageerror",e=>errores.push(e.message));
    await p.goto(url).catch(()=>{});
    await p.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker.controller&&
      typeof abrir==="function"&&document.getElementById("aislacion").textContent==="sí",null,{timeout:60000});
    await p.locator("#form [name=name]").fill("Copia SDK publicado");
    await p.locator("#form [name=package]").fill(pkg);
    await p.locator("#crear-proyecto").click();
    await p.waitForFunction(pkg=>document.getElementById("codigo").value.includes(pkg),pkg);
    await p.locator("#alternar-panel").click();
    await p.locator("#panel-tab-compilar").click();
    if(!await p.locator("#detalle-sdk").evaluate(el=>el.open))await p.locator("#detalle-sdk summary").click();
    await p.locator("#traer-android-jar").click();
    // Las escrituras de JAR y metadatos son separadas en el gestor original;
    // comprobar ambos bytes reales, no que el botón se haya activado.
    const leerSdk=()=>p.evaluate(async()=>{
      try{
        const sdk=await(await navigator.storage.getDirectory()).getDirectoryHandle("sdk");
        const f=await(await sdk.getFileHandle("android.jar")).getFile();
        const bytes=await f.arrayBuffer();
        const sha=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))]
          .map(x=>x.toString(16).padStart(2,"0")).join("");
        const meta=JSON.parse(await(await(await sdk.getFileHandle("android-jar-origen.json")).getFile()).text());
        return meta.sha256===sha?{bytes:f.size,sha,meta}:null;
      }catch{return null;}
    });
    let instalado;
    for(let i=0;i<120&&!instalado;i++){instalado=await leerSdk();if(!instalado)await p.waitForTimeout(250);}
    assert.equal(instalado?.sha,sha);
    assert.equal(instalado?.meta.tipo,"publicado");
    assert.equal(instalado?.bytes,jar.length);
    assert.equal(await p.evaluate(async()=>{
      const sdk=await(await navigator.storage.getDirectory()).getDirectoryHandle("sdk");
      try{await sdk.getDirectoryHandle("catalogo");return true;}catch(e){if(e.name==="NotFoundError")return false;throw e;}
    }),false,"No se ha sembrado ningún SDK canónico");
    await p.locator('#pestanas button[data-vista="crear"]').click();
    await p.locator("#abrir-copias-proyecto").click();
    await p.locator("#copias-revisar").click();
    await p.waitForFunction(()=>!document.getElementById("copias-detalle").hidden);
    await p.locator("#copias-confirmar").click();
    await p.waitForFunction(()=>document.getElementById("copias-lista").children.length===1);
    const popup=context.waitForEvent("page");
    await p.locator('#copias-lista button[aria-label^="Abrir la copia editable"]').click();
    const c=await popup;
    c.on("pageerror",e=>{errores.push(e.message);console.error("sdk copy pageerror:",e.message);});
    await c.waitForURL(/editor-copia\.html#/);
    await c.waitForFunction(()=>document.getElementById("vista")&&!document.getElementById("vista").hidden);
    await c.locator("#compilacion summary").click();
    await c.getByText("Se compilan solo los cambios guardados.",{exact:true}).waitFor();
    assert.equal(await c.locator("#sdk-copia").inputValue(),descriptor);
    assert.equal(await c.locator("#compilar-copia").isEnabled(),true);
    await c.locator("#compilar-copia").click();
    await c.getByText("APK de prueba verificado.",{exact:true}).waitFor({timeout:90000});
    const evento=c.waitForEvent("download");await c.locator("#descargar-apk").click();
    const download=await evento;
    assert.equal(download.suggestedFilename(),pkg+"-debug.apk");
    const fichero=await download.path(),bytes=await readFile(fichero),digest=hash(bytes);
    const verificador=process.env.APKC_VERIFICADOR_LOCAL;
    assert.ok(verificador,"Se exige el verificador nativo");
    const salida=execFileSync(verificador,["verify",fichero],{encoding:"utf8"});
    console.log(salida.trim());
    assert.match(execFileSync(process.env.AAPT2,["dump","badging",fichero],{encoding:"utf8"}),new RegExp("package: name='"+pkg+"'"));
    assert.deepEqual(await leerSdk(),instalado,"La copia no modifica ni migra el SDK clásico");
    const id=new URL(c.url()).hash.slice(1);
    // Alterar el JAR en el mismo perfil de prueba, manteniendo exactamente su
    // tamaño. No debe ofrecerlo ni reemplazar la APK anterior.
    await p.evaluate(async()=>{
      const sdk=await(await navigator.storage.getDirectory()).getDirectoryHandle("sdk");
      const f=await sdk.getFileHandle("android.jar"),b=new Uint8Array(await(await f.getFile()).arrayBuffer());
      b[0]^=1;
      const w=await f.createWritable();await w.write(b);await w.close();
    });
    const negativo=await c.evaluate(async({id,descriptor})=>{
      const m=await import("./build-copia-opfs.mjs");
      const lista=await m.sdkInstaladosParaCopia(id);
      let rechazo=null;
      try{await m.compilarCopiaDebug(id,descriptor);}catch(e){rechazo=e.message;}
      const ultima=await m.localizarUltimoApkDeCopia(id);
      return {lista:lista.map(f=>f.id),rechazo,sha256:ultima.sha256};
    },{id,descriptor});
    assert.deepEqual(negativo.lista,[]);
    assert.match(negativo.rechazo,/no coincide/);
    assert.equal(negativo.sha256,digest);
    assert.deepEqual(errores,[]);
    console.log("PASS: "+motor+" gestor real SDK AOSP → copia UUID → APK firmado "+digest+
      "; JAR alterado rechazado, APK anterior intacta");
  }finally{await context?.close();await browser?.close();if(perfil)await rm(perfil,{recursive:true,force:true});await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
