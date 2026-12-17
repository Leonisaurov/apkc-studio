/* Opt-in e2e for exact SDKs supplied locally; no JAR or APK leaves Chromium. */
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const http=require("node:http"), {createHash}=require("node:crypto"), {chromium}=require("playwright");
const [siteArg,jarOwn,jar34,api="33",zipGoogle33]=process.argv.slice(2);
const site=fs.realpathSync(siteArg), prefix="/apkc-studio/";
const hashes={
  27:"1e35fd411b9c4fee48e1da540b15e778ae496353988e1ad9d9f38b3f9145c01d",
  28:"27fdb37bd664ed49be8227fb532045f1f3465fd97649eb703a6bae4eb9d41c31",
  29:"c8eb5aec0269fb0d7becf6afc8c3c41c40ce6b250275857ed3beea2c8624c943",
  30:"c8c2ffe34b199956ebc0b3503ad881e11f3c9f4719bf7b5f4d4bccbe8e8dcbf4",
  33:"4ec4068e5018acc9dd56530c34054422f2da68f70bdd9f594028f0946a83c5f0",
};
assert.ok(Object.hasOwn(hashes,api));
const hashOwn=hashes[api];
const hash34="930a1615110a8472d092b2a3bc71b0729c31dc47555fde3c9afa0d9f187ec204";
const sha=file=>createHash("sha256").update(fs.readFileSync(file)).digest("hex");
assert.deepEqual([sha(jarOwn),sha(jar34)],[hashOwn,hash34]);
const hashGoogle33="fd628aa21321859a9035c6aae4b084b7d3fdb3f230be5cd5ec76541e32f7c963";
if(zipGoogle33){
  assert.equal(api,"33");
  const zip=fs.readFileSync(zipGoogle33);
  assert.equal(zip.length,67334237);
  assert.equal(createHash("sha1").update(zip).digest("hex"),"394bc86d8d3452aa4d419b67743025a6fb2cd9d0");
}
const mime={".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".html":"text/html",".json":"application/json",".wasm":"application/wasm",".webmanifest":"application/manifest+json"};
const server=http.createServer((req,res)=>{
  const u=new URL(req.url,"http://127.0.0.1");
  if(req.method!=="GET"||!u.pathname.startsWith(prefix))return res.writeHead(404).end();
  const file=path.resolve(site,u.pathname.slice(prefix.length)||"index.html");
  if(!file.startsWith(site+path.sep))return res.writeHead(404).end();
  try {res.writeHead(200,{"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp",
    "Content-Type":mime[path.extname(file)]||"application/octet-stream"}).end(fs.readFileSync(file));}
  catch{if(!res.headersSent)res.writeHead(404);res.end();}
});
function compilacion(axml){
  const b=Buffer.from(axml); let nombres=[];
  for(let pos=8;pos<b.length;){
    const kind=b.readUInt16LE(pos),head=b.readUInt16LE(pos+2),size=b.readUInt32LE(pos+4);
    assert.ok(size>=head&&head>=8&&pos+size<=b.length);
    if(kind===1){
      const n=b.readUInt32LE(pos+8),utf8=(b.readUInt32LE(pos+16)&256)!==0,pool=pos+b.readUInt32LE(pos+20);
      for(let j=0;j<n;j++){
        let x=pool+b.readUInt32LE(pos+head+4*j);
        if(utf8){x+=b[x]>127?2:1;let l=b[x++];if(l>127)l=((l&127)<<8)|b[x++];nombres.push(b.toString("utf8",x,x+l));}
        else{let l=b.readUInt16LE(x);x+=2;if(l>32767){l=((l&32767)<<16)|b.readUInt16LE(x);x+=2;}nombres.push(b.toString("utf16le",x,x+2*l));}
      }
    }else if(kind===0x102){
      const ext=pos+16,base=ext+b.readUInt16LE(ext+8),step=b.readUInt16LE(ext+10),n=b.readUInt16LE(ext+12);
      if(nombres[b.readUInt32LE(ext+4)]==="manifest"){
        const nombresMeta=["compileSdkVersion","platformBuildVersionCode"], meta={};
        for(let i=0;i<n;i++){const u=base+step*i,name=nombres[b.readUInt32LE(u+4)];if(nombresMeta.includes(name))meta[name]=b.readUInt32LE(u+16);}
        return meta;
      }
    }
    pos+=size;
  }
  return null;
}
(async()=>{
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const origin="http://127.0.0.1:"+server.address().port+prefix;
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME||undefined,args:["--disable-background-networking","--disable-dev-shm-usage"]});
    const p=await browser.newPage(),errors=[],outside=[];
    p.on("pageerror",e=>errors.push(e.message));
    await p.context().route("**/*",r=>{
      if(r.request().method()==="GET"&&r.request().url().startsWith(origin))return r.continue();
      outside.push(r.request().url());return r.abort();
    });
    await p.goto(origin);
    await p.waitForFunction(()=>window.crossOriginIsolated&&!!document.querySelector("#api-version")?.value&&!!navigator.serviceWorker.controller);
    const options=await p.locator("#api-version option").evaluateAll(os=>os.filter(o=>!o.disabled).map(o=>o.value));
    assert.deepEqual(options,["27","28","29","30","31","32","33","34","35"]);
    const seleccionar=api=>p.locator("#api-version").selectOption(api);
    const dialogo=async()=>{
      await p.evaluate(async()=>{const m=await import("./pestana.js"); m.mostrarPanel("compilar");document.querySelector("#detalle-sdk").open=true;});
      await p.locator("#abrir-dialogo-sdk").evaluate(el=>el.click());
      return p.evaluate(()=>({open:document.querySelector("#dialogo-sdk").open,
        google:!document.querySelector("#sdk-google").hidden,focus:document.activeElement.id,
        href:document.querySelector("#sdk-descarga").getAttribute("href"),
        fuentes:!document.querySelector("#sdk-aosp-fuentes").hidden}));
    };
    const cerrar=()=>p.locator("#sdk-cerrar").click();
    const importar=async file=>{
      await p.locator("#android-jar").setInputFiles(file);
      return p.evaluate(async()=>await (await import("./pestana.js")).usarJarElegido().catch(e=>e.message));
    };
    const huellas=()=>p.evaluate(async api=>{
      const {hospedador}=await import("./pestana.js");
      const digest=async name=>{const b=await hospedador.bytes(name);return b?.length?
        Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join(""):null;};
      return Promise.all(["/sdk/android-"+api+".jar","/sdk/android.jar","/sdk/android-35.jar"].map(digest));
    },api);
    assert.equal(await p.locator("#api-version").inputValue(),"34");
    assert.deepEqual(await dialogo(),{open:true,google:true,focus:"sdk-entiendo",
      href:"https://dl.google.com/android/repository/platform-34-ext7_r03.zip",fuentes:false});
    await cerrar();
    assert.equal(await importar(jar34),true);
    await seleccionar(api);
    const oficial={27:"27_r03",28:"28_r06",29:"29_r05",30:"30_r03",33:"33-ext3_r03"}[api];
    assert.deepEqual(await dialogo(),{open:true,google:true,focus:"sdk-elegir-archivo",
      href:"https://dl.google.com/android/repository/platform-"+oficial+".zip",fuentes:true});
    if(api==="33"){
      assert.equal(await p.locator("#sdk-descarga").getAttribute("aria-disabled"),"true");
      await p.locator("#sdk-entiendo").check();
      assert.equal(await p.locator("#sdk-descarga").getAttribute("aria-disabled"),"false");
    }
    if(api==="27"){
      assert.match(await p.locator("#sdk-aosp-estado").textContent(),/API 27 parcial/);
      assert.match(await p.locator("#sdk-aosp-fuentes a").getAttribute("href"),/d6b7162b/);
    }
    if(api==="28"){
      assert.match(await p.locator("#sdk-aosp-estado").textContent(),/API 28 parcial/);
      assert.match(await p.locator("#sdk-aosp-fuentes a").getAttribute("href"),/884d5703/);
    }
    await cerrar();
    assert.match(await importar(jar34),/JAR es de API 34/);
    assert.deepEqual(await huellas(),[null,hash34,null]);
    assert.equal(await importar(jarOwn),true);
    assert.match(await importar(jar34),/JAR es de API 34/);
    assert.deepEqual(await huellas(),[hashOwn,hash34,null]);
    let esperado=hashOwn;
    if(zipGoogle33){
      assert.equal(await importar(zipGoogle33),true);
      assert.match(await p.locator("#estado-jar").textContent(),/API 33 verificada por huella · SDK de Google/);
      esperado=hashGoogle33;
      assert.deepEqual(await huellas(),[esperado,hash34,null]);
      assert.match(await importar(jar34),/JAR es de API 34/);
      assert.deepEqual(await huellas(),[esperado,hash34,null]);
    }
    for(const plantilla of ["contador","lienzo","chatbt"]){
      await p.evaluate(async()=>{const {hospedador}=await import("./pestana.js");
        await hospedador.limpiar("/proyecto");(await import("./vistas.js")).mostrar("crear");});
      await p.locator("#plantilla").selectOption(plantilla);
      p.once("dialog",dlg=>dlg.accept());
      await p.locator("#crear-proyecto").click();
      await p.waitForFunction(()=>document.querySelector("#estado-crear").textContent.includes("proyecto creado"));
      if(zipGoogle33){
        await p.evaluate(async()=>{(await import("./pestana.js")).mostrarPanel("compilar");
          document.querySelector("#estado-verificacion").textContent="";});
        await p.locator("#compilar-debug").click();
        await p.waitForFunction(()=>document.querySelector("#estado-verificacion")?.textContent.includes("APK Signature Scheme v2"));
      }
      const r=await p.evaluate(async ([api,realClick])=>{
        const m=await import("./pestana.js");
        if(api==="28"){
          const xml=await m.hospedador.texto("/proyecto/AndroidManifest.xml");
          const pkg=/package="([a-zA-Z0-9_.]+)"/.exec(xml)?.[1];
          if(!pkg)throw Error("missing template package");
          const probe="package "+pkg+"; public final class Api28Probe {"+
            " public static String[] spans(android.text.SpannableString s) { char[] t=new char[]{0};"+
            " s.getChars(0,1,t,0); return s.getSpans(0,s.length(),String.class); }"+
            " public static boolean hasNfc(android.nfc.tech.NfcA a) throws java.io.IOException {"+
            " a.connect(); boolean ok=a.isConnected(); a.close(); return ok; } }";
          const archivo="/proyecto/src/"+pkg.replaceAll(".","/")+"/Api28Probe.java";
          const escrito=await m.hospedador.escribir(archivo,new TextEncoder().encode(probe));
          if(escrito.tipo==="error")throw Error(escrito.error);
          if((await m.hospedador.texto(archivo))!==probe)throw Error("probe readback failed");
        }
        const b=realClick?{codigo:Number(document.querySelector("#ultimo-codigo").textContent)}:await m.compilarDebug();
        if(b?.codigo!==0)throw Error(document.querySelector("#consola-pestana").textContent.slice(-2500));
        const apk=await m.hospedador.bytes("/proyecto/build/app.apk");
        const zip=await m.leerZip(apk);
        if(api==="28"&&!zip.some(f=>f.ruta==="classes.dex"&&new TextDecoder().decode(f.datos).includes("Api28Probe")))
          throw Error("La prueba Java no figura en el APK.");
        const axml=zip.find(f=>f.ruta==="AndroidManifest.xml").datos;
        const v=await m.verificarLoCompilado();
        return {axml:Array.from(axml),bytes:apk.length,codigo:v.codigo,veredicto:document.querySelector("#estado-verificacion").textContent};
      },[api,!!zipGoogle33]);
      assert.ok(r.bytes>1000);
      assert.equal(r.codigo,0);
      assert.match(r.veredicto,/v2 \(APK Signature Scheme v2\): ok/);
      assert.deepEqual(compilacion(r.axml),api==="27"?{}:{compileSdkVersion:Number(api),platformBuildVersionCode:Number(api)});
      console.log(zipGoogle33?"APKC_STUDIO_GOOGLE_SDK_ZIP_UI_COMPILE_SIGNED":"APKC_STUDIO_OWN_SDK_UI_COMPILE_SIGNED",api,plantilla,r.bytes);
    }
    await p.evaluate(async()=>{(await import("./vistas.js")).mostrar("crear");});
    await seleccionar("35");
    assert.deepEqual(await dialogo(),{open:true,google:true,focus:"sdk-entiendo",
      href:"https://dl.google.com/android/repository/platform-35_r02.zip",fuentes:false});
    await cerrar();
    assert.match(await importar(jarOwn),new RegExp("JAR es de API "+api));
    assert.deepEqual(await huellas(),[esperado,hash34,null]);
    assert.deepEqual([outside,errors],[[],[]]);
    console.log("APKC_STUDIO_SDK_IMPORT_ISOLATES_ADJACENT_SDKS",api);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
