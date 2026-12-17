/* Opt-in browser check: locally supplied Google platform ZIP is never served or uploaded. */
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const http=require("node:http"), {createHash}=require("node:crypto"), {chromium}=require("playwright");
const [siteArg,api,zip,jar34,build]=process.argv.slice(2);
const site=fs.realpathSync(siteArg), prefix="/apkc-studio/";
const oficiales={
  27: ["platform-27_r03.zip", 65635348, "35f747e7e70b2d16e0e4246876be28d15ea1c353", "c94be7c1b823cd9672636f92d3c995e85cecb3674b2cbd4e8614db731367dc7f"],
  28: ["platform-28_r06.zip", 75565084, "9a4e52b1d55bd2e24216b150aafae2503d3efba6", "d20853d289a5161d9cf1c1268d7923076487d4fa68c970b0733e2d5a0ccfc3c5"],
  29: ["platform-29_r05.zip", 78293913, "9d8a7e0ffa5168dbca6c60355b9129c6c7572aff", "d4ce0daae1695abc7497009c61237f774f52c6ffdc222784e03f60effb917532"],
  30: ["platform-30_r03.zip", 52328361, "e7c6280901dcfa511af098d67dd88c4dfcbc6ea2", "96ccfdc84d15fad4e22d76cbb8ef38b150a4b56327957067875ca7e18113a424"],
  31: ["platform-31_r01.zip", 56475526, "ca5bcaa565cb37e9d287051d6dd0e49a5426ec29", "d53c940da56e816deb259c3b43b667b43d82d8615029ee10fa5bff641ef0123d"],
  32: ["platform-32_r01.zip", 66108299, "afae86ed55d29733d50996ffed832f2d1bd75b9a", "173d24a7b972769008d3c789073c21b3be6a8ecdbf946bacb9ef261b70fdfa54"],
  33: ["platform-33-ext3_r03.zip", 67334237, "394bc86d8d3452aa4d419b67743025a6fb2cd9d0", "fd628aa21321859a9035c6aae4b084b7d3fdb3f230be5cd5ec76541e32f7c963"],
  34: ["platform-34-ext7_r03.zip", 63180081, "1f2e9478d6a7601425ceaa553311dc43191f103d", "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad"],
  35: ["platform-35_r02.zip", 64273788, "0bb560a90a7a2cbd0dd8348224d518b638fe7949", "4566663c3876e022b4fa4ced8c8697c4ab1688267f090114fd92d027b32e619b"],
};
const soloOpciones=api==="--solo-opciones";
assert.ok(soloOpciones||Object.hasOwn(oficiales,api));
const [nombre,tamano,shaZip,shaJar]=oficiales[api]||[];
const aosp34="930a1615110a8472d092b2a3bc71b0729c31dc47555fde3c9afa0d9f187ec204";
if(!soloOpciones){
  const zipBytes=fs.readFileSync(zip);
  assert.equal(zipBytes.length,tamano);
  assert.equal(createHash("sha1").update(zipBytes).digest("hex"),shaZip);
  assert.equal(createHash("sha256").update(fs.readFileSync(jar34)).digest("hex"),aosp34);
}
const mime={".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".html":"text/html",
  ".json":"application/json",".wasm":"application/wasm",".webmanifest":"application/manifest+json"};
const server=http.createServer((req,res)=>{
  const u=new URL(req.url,"http://127.0.0.1");
  if(req.method!=="GET"||!u.pathname.startsWith(prefix))return res.writeHead(404).end();
  const file=path.resolve(site,u.pathname.slice(prefix.length)||"index.html");
  if(!file.startsWith(site+path.sep))return res.writeHead(404).end();
  try{res.writeHead(200,{"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp",
    "Content-Type":mime[path.extname(file)]||"application/octet-stream"}).end(fs.readFileSync(file));}
  catch{if(!res.headersSent)res.writeHead(404);res.end();}
});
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
    await p.waitForFunction(()=>window.crossOriginIsolated&&!!navigator.serviceWorker.controller);
    const select=a=>p.locator("#api-version").selectOption(a);
    const importar=async f=>{
      await p.locator("#android-jar").setInputFiles(f);
      return p.evaluate(async()=>await (await import("./pestana.js")).usarJarElegido().catch(e=>e.message));
    };
    const digest=async api=>p.evaluate(async a=>{
      const {hospedador}=await import("./pestana.js");
      const b=await hospedador.bytes(a==="34"?"/sdk/android.jar":"/sdk/android-"+a+".jar");
      return b?.length?Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join(""):null;
    },api);
    const comprobarOpciones=async a=>{
      await select(a);
      await p.evaluate(async()=>{(await import("./pestana.js")).mostrarPanel("compilar");
        document.querySelector("#detalle-sdk").open=true;});
      await p.locator("#abrir-dialogo-sdk").evaluate(el=>el.click());
      assert.ok(await p.locator("#sdk-google").isVisible());
      assert.equal(await p.locator("#sdk-aosp-fuentes").isVisible(),Number(a)<=33);
      assert.equal(await p.locator("#sdk-descarga").getAttribute("href"),"https://dl.google.com/android/repository/"+oficiales[a][0]);
      assert.equal(await p.locator("#sdk-descarga").getAttribute("aria-disabled"),"true");
      await p.locator("#sdk-entiendo").check();
      assert.equal(await p.locator("#sdk-descarga").getAttribute("aria-disabled"),"false");
      await p.locator("#sdk-cerrar").click();
    };
    if(soloOpciones){
      for(const a of Object.keys(oficiales))await comprobarOpciones(a);
      assert.deepEqual([outside,errors],[[],[]]);
      console.log("APKC_STUDIO_GOOGLE_PROVIDER_AND_CONSENT_27_35_OK");
      return;
    }
    await select("34");
    assert.equal(await importar(jar34),true);
    await comprobarOpciones(api);
    assert.equal(await importar(zip),true);
    assert.match(await p.locator("#estado-jar").textContent(),new RegExp("API "+api+" verificada por huella · SDK de Google"));
    assert.equal(await digest(api),shaJar);
    if(api!=="34")assert.equal(await digest("34"),aosp34);
    const vecina=api==="35"?"34":String(Number(api)+1);
    const anterior=await digest(vecina);
    await select(vecina);
    assert.match(await importar(zip),new RegExp("El JAR es de API "+api+";"));
    assert.equal(await digest(vecina),anterior);
    assert.equal(await digest(api),shaJar);
    console.log("APKC_STUDIO_GOOGLE_ZIP_CONSENT_AND_ISOLATION_OK",api,nombre);
    if(build==="--compilar"){
      await select(api);
      await p.evaluate(async()=>(await import("./vistas.js")).mostrar("crear"));
      await p.locator("#plantilla").selectOption("contador");
      p.once("dialog",dlg=>dlg.accept());
      await p.locator("#crear-proyecto").click();
      await p.waitForFunction(()=>document.querySelector("#estado-crear").textContent.includes("proyecto creado"));
      await p.evaluate(async()=>(await import("./pestana.js")).mostrarPanel("compilar"));
      await p.locator("#compilar-debug").click();
      try{
        await p.waitForFunction(()=>document.querySelector("#estado-verificacion")?.textContent.includes("APK Signature Scheme v2")||
          document.querySelector("#estado-pestana")?.textContent.includes("la compilación falló")||
          document.querySelector("#ultimo-codigo")?.textContent==="no compilé");
        assert.match(await p.locator("#estado-verificacion").textContent(),/v2 .+ ok/);
      }catch(e){
        throw Error("Compilar debug, API "+api+": "+(await p.locator("#consola-pestana").textContent()).slice(-2200),{cause:e});
      }
      assert.equal((await p.locator("#ultimo-codigo").textContent()).trim(),"0");
      console.log("APKC_STUDIO_GOOGLE_ZIP_CONTA_DEBUG_V2_OK",api);
    }
    assert.deepEqual([outside,errors],[[],[]]);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
