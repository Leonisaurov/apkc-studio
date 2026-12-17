/* Opt-in e2e for exact SDKs supplied locally; no JAR or APK leaves Chromium. */
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const http=require("node:http"), {createHash}=require("node:crypto"), {chromium}=require("playwright");
const [siteArg,jar31,jar32]=process.argv.slice(2);
const site=fs.realpathSync(siteArg), prefix="/apkc-studio/";
const hashes={
  31:"7c920716e6e1531e4eba88d84d0fe7abf94e471662117c2e8387e9d9ed6c2722",
  32:"1a9c2ab598b88ae168dd453a55d34ca4db026c5bdba032cd5b78ee0d253d5934",
};
const files={31:jar31,32:jar32};
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
for(const api of ["31","32"]) assert.equal(sha(fs.readFileSync(files[api])),hashes[api]);
const mime={".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".html":"text/html",".json":"application/json",".wasm":"application/wasm",".webmanifest":"application/manifest+json"};
const server=http.createServer((req,res)=>{
  const u=new URL(req.url,"http://127.0.0.1");
  if(req.method!=="GET"||!u.pathname.startsWith(prefix))return res.writeHead(404).end();
  const file=path.resolve(site,u.pathname.slice(prefix.length)||"index.html");
  if(!file.startsWith(site+path.sep)||/\.(?:jar|apk|jks)$/i.test(file))return res.writeHead(404).end();
  try {res.writeHead(200,{"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp",
    "Content-Type":mime[path.extname(file)]||"application/octet-stream"}).end(fs.readFileSync(file));}
  catch{if(!res.headersSent)res.writeHead(404);res.end();}
});
function compilacion(axml){
  const b=Buffer.from(axml); let nombres=[], meta={};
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
      if(["manifest","uses-sdk"].includes(nombres[b.readUInt32LE(ext+4)])){
        const nombresMeta=["compileSdkVersion","platformBuildVersionCode","minSdkVersion","targetSdkVersion"];
        for(let i=0;i<n;i++){const u=base+step*i,name=nombres[b.readUInt32LE(u+4)];if(nombresMeta.includes(name))meta[name]=b.readUInt32LE(u+16);}
      }
    }
    pos+=size;
  }
  return meta;
}
(async()=>{
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const origin="http://127.0.0.1:"+server.address().port+prefix;
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME||undefined,args:["--disable-background-networking","--disable-dev-shm-usage"]});
    const ctx=await browser.newContext(), p=await ctx.newPage(), external=[], errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    ctx.on("request",r=>{if(!r.url().startsWith(origin))external.push(r.url());});
    await ctx.route("**/*",r=>r.request().method()==="GET"&&r.request().url().startsWith(origin)?r.continue():r.abort());
    await p.goto(origin);
    await p.waitForFunction(()=>window.crossOriginIsolated&&!!navigator.serviceWorker.controller&&!!document.querySelector("#api-version")?.value);
    const sdk=p.locator("#api-version");
    assert.deepEqual(await sdk.locator("option:not(:disabled)").evaluateAll(xs=>xs.map(o=>o.value)),["27","28","29","30","31","32","33","34","35"]);
    assert.equal(await sdk.inputValue(),"34");
    const huellas=()=>p.evaluate(async()=>{
      const {hospedador}=await import("./pestana.js");
      const digest=async name=>{const b=await hospedador.bytes(name);return b?.length?
        Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join(""):null;};
      return Promise.all(["/sdk/android-31.jar","/sdk/android-32.jar","/sdk/android.jar"].map(digest));
    });
    const mostrar=nombre=>p.evaluate(async v=>(await import("./vistas.js")).mostrar(v),nombre);
    const compilar=()=>p.evaluate(async()=>{(await import("./pestana.js")).mostrarPanel("compilar");});
    const importar=async (jar,resultado)=>{
      await p.locator("#detalle-sdk").evaluate(el=>{el.open=true;});
      await p.locator("#abrir-dialogo-sdk").click();
      assert.ok(await p.locator("#dialogo-sdk").evaluate(el=>el.open));
      assert.ok(await p.locator("#sdk-google").isVisible());
      assert.equal(await p.locator("#sdk-descarga").getAttribute("href"),
        "https://dl.google.com/android/repository/platform-"+await p.locator("#api-version").inputValue()+"_r01.zip");
      assert.equal(await p.locator("#sdk-descarga").getAttribute("aria-disabled"),"true");
      assert.ok(await p.locator("#sdk-usar-servidor").isHidden());
      assert.match(await p.locator("#sdk-aosp-fuentes a").getAttribute("href"),/6942b856b966c71e11accc957c20ab88459e186f/);
      const chooser=p.waitForEvent("filechooser");
      await p.locator("#sdk-elegir-archivo").click();
      await (await chooser).setFiles(jar);
      await p.locator("#usar-android-jar").click();
      await p.waitForFunction(s=>document.getElementById("estado-pestana").textContent.includes(s),resultado);
    };
    for(const api of ["31","32"]){
      const otro=api==="31"?"32":"31";
      await mostrar("crear");
      await sdk.selectOption(api);
      assert.equal(await p.locator("#sdk-version").inputValue(),api);
      assert.equal(await p.locator("#codename").inputValue(),api==="31"?"12":"12.1");
      const plantilla=api==="31"?"lienzo":"chatbt";
      await p.locator("#plantilla").selectOption(plantilla);
      p.once("dialog",d=>d.accept());
      await p.locator("#crear-proyecto").click();
      await p.waitForFunction(()=>document.getElementById("estado-crear").textContent.includes("proyecto creado"));
      // A project can explicitly keep a target different from its compiler API.
      await p.evaluate(async()=>{
        const {hospedador:h}=await import("./pestana.js"), ruta="/proyecto/AndroidManifest.xml";
        const texto=(await h.texto(ruta)).replace(/minSdkVersion="\d+"/,'minSdkVersion="23"')
          .replace(/targetSdkVersion="\d+"/,'targetSdkVersion="34"');
        const r=await h.escribir(ruta,new TextEncoder().encode(texto));
        if(r?.tipo==="error")throw Error(r.error);
      });
      await compilar();
      const cross=await huellas();
      await importar(files[otro],"El JAR es de API "+otro);
      assert.deepEqual(await huellas(),cross);
      const bytes=fs.readFileSync(files[api]); bytes[bytes.length-10]^=1;
      await importar({name:"android-stub-"+api+".jar",mimeType:"application/java-archive",buffer:bytes},"No se pudo verificar la API del JAR");
      assert.deepEqual(await huellas(),cross);
      await importar(files[api],"JAR de API "+api+" verificado");
      assert.deepEqual(await huellas(),api==="31"?[hashes[31],null,null]:[hashes[31],hashes[32],null]);
      await p.locator("#estado-verificacion").evaluate(el=>{el.textContent="pendiente de verificar";});
      await p.locator("#compilar-debug").click();
      await p.waitForFunction(n=>document.getElementById("ultimo-codigo").textContent.trim()==="0"&&document.getElementById("consola-pestana").textContent.includes("--sdk-version "+n+" --codename "),api);
      await p.waitForFunction(async()=>{
        const m=await import("./pestana.js");
        return (await m.hospedador.bytes("/proyecto/build/app.apk"))?.length>1000;
      });
      const r=await p.evaluate(async()=>{
        const m=await import("./pestana.js"), h=m.hospedador;
        const b=await h.bytes("/proyecto/build/app.apk"), doc=await h.texto("/proyecto/AndroidManifest.xml");
        const xml=(await m.leerZip(b)).find(x=>x.ruta==="AndroidManifest.xml");
        const v=await m.verificarLoCompilado();
        return {bytes:b.length,doc,axml:[...xml.datos],code:v.codigo,signature:document.getElementById("estado-verificacion").textContent};
      });
      assert.equal(r.code,0);
      assert.match(r.signature,/v2 \(APK Signature Scheme v2\): ok/);
      assert.ok(r.bytes>1000);
      const attr=n=>Number(new RegExp(n+'="(\\d+)"').exec(r.doc)?.[1]);
      assert.deepEqual([attr("minSdkVersion"),attr("targetSdkVersion")],[23,34]);
      assert.deepEqual(compilacion(r.axml),{compileSdkVersion:+api,platformBuildVersionCode:+api,minSdkVersion:23,targetSdkVersion:34});
      console.log("APKC_STUDIO_API12_UI_SIGNED",api,plantilla,r.bytes,JSON.stringify(compilacion(r.axml)));
      // The second template must not silently leave the previous APK intact.
      await p.evaluate(async()=>{await (await import("./pestana.js")).hospedador.limpiar("/proyecto");});
    }
    await p.reload();
    await p.waitForFunction(()=>document.querySelector("#api-version")?.value==="32"&&!!navigator.serviceWorker.controller);
    assert.deepEqual(await huellas(),[hashes[31],hashes[32],null]);
    await p.evaluate(()=>localStorage.setItem("apkc-studio/sdk-verificado","99"));
    await p.reload();
    await p.waitForFunction(()=>document.querySelector("#api-version")?.value==="34"&&!!navigator.serviceWorker.controller);
    assert.deepEqual(await huellas(),[hashes[31],hashes[32],null]);
    assert.equal((await p.request.get(origin+"android-stub-31.jar")).status(),404);
    assert.deepEqual([external,errors],[[],[]]);
    console.log("APKC_STUDIO_API12_IMPORT_ONLY_OPFS_CROSS_CORRUPT_RELOAD_OK");
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
