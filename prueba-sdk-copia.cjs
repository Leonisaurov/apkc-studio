const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {createHash}=require("node:crypto");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,extname,sep}=require("node:path");
const {chromium}=require("playwright");
const prefijo="/apkc-studio/", api=34;

(async()=>{
  const dist=await realpath(process.argv[2]);
  const jars={"google-34":await readFile(process.env.GOOGLE_JAR_34),
    "apkc-34":await readFile(process.env.APKC_JAR_34)};
  assert.equal(createHash("sha256").update(jars["google-34"]).digest("hex"),
    "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");
  assert.equal(createHash("sha256").update(jars["apkc-34"]).digest("hex"),
    "930a1615110a8472d092b2a3bc71b0729c31dc47555fde3c9afa0d9f187ec204");
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",
    ".css":"text/css",".json":"application/json",".wasm":"application/wasm",".webmanifest":"application/manifest+json"};
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,"http://localhost").pathname;
    if(!path.startsWith(prefijo))return res.writeHead(404).end();
    const rel=path.slice(prefijo.length), bytes=jars[rel.replace(/^prueba-/,"").replace(/\.jar$/,"")];
    if(rel.startsWith("prueba-") && bytes)return res.writeHead(200,{"Content-Type":"application/java-archive"}).end(bytes);
    const file=resolve(dist,rel||"index.html");
    if(!file.startsWith(dist+sep))return res.writeHead(404).end();
    try{
      const data=await readFile(file);
      res.writeHead(200,{"Content-Type":mime[extname(file)]||"application/octet-stream",
        "Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(data);
    }catch{res.writeHead(404).end();}
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const c=await browser.newContext(process.env.APKC_PRUEBA_TACTIL ?
      {viewport:{width:390,height:720},hasTouch:true,isMobile:true} : {});
    const url="http://127.0.0.1:"+server.address().port+prefijo;
    await c.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
    const inicio=await c.newPage();
    await inicio.goto(url);
    await inicio.waitForFunction(()=>crossOriginIsolated && !!navigator.serviceWorker.controller);
    const [a,b]=await inicio.evaluate(async(api)=>{
      const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
      const {CATALOGO_SDK}=await import("./catalogo-sdk.mjs");
      const root=await navigator.storage.getDirectory();
      async function escribir(ruta,bytes) {
        const partes=ruta.split("/").filter(Boolean);
        let dir=root;
        for(const x of partes.slice(0,-1))dir=await dir.getDirectoryHandle(x,{create:true});
        const w=await (await dir.getFileHandle(partes.at(-1),{create:true})).createWritable();
        await w.write(bytes);await w.close();
      }
      globalThis.ponerJar=async(id,modo)=>{
        const ruta=CATALOGO_SDK.rutaCanonica(CATALOGO_SDK.porId(id));
        if(modo==="borrar"){
          const p=ruta.split("/").filter(Boolean);
          let dir=root; for(const x of p.slice(0,-1))dir=await dir.getDirectoryHandle(x);
          return dir.removeEntry(p.at(-1));
        }
        const bytes=new Uint8Array(await (await fetch("./prueba-"+id+".jar")).arrayBuffer());
        if(modo==="corrupto")bytes[100]^=1;
        await escribir(ruta,bytes);
      };
      await ponerJar("google-34");
      await escribir("/proyecto/legacy.txt","LEGACY");
      localStorage.setItem("apkc-studio:sdk:/proyecto","preferencia legacy");
      return await Promise.all(["Alfa","Beta"].map(nombre=>crearProyectoEditablePlantilla({
        nombre,paquete:"com.prueba."+nombre.toLowerCase(),plantilla:"hola",api
      })));
    },api);

    const sdk=p=>p.getByLabel("SDK de compilación"), estado=p=>p.locator("#estado-compilar");
    const compilar=p=>p.getByRole("button",{name:"Compilar",exact:true});
    const abrirPanel=async p=>{
      await p.getByText("Compilar APK de prueba",{exact:true}).click();
      await p.waitForFunction(()=>{const txt=document.querySelector("#estado-compilar").textContent;
        return txt && txt!=="Consultando SDK instalados…";});
    };
    const editar=async x=>{
      const p=await c.newPage();
      await p.goto(url+"editor-copia.html#"+x.identidad.id);
      await abrirPanel(p);
      return p;
    };
    const a1=await editar(a);
    assert.equal(await sdk(a1).inputValue(),"google-34"); // único SDK, sin preferencia escrita
    assert.equal(await a1.evaluate(clave=>localStorage.getItem(clave),a.ajustesSdk),null);
    await inicio.evaluate(()=>ponerJar("apkc-34"));
    const b1=await editar(b);
    assert.equal(await sdk(b1).inputValue(),""); // dos SDK, sin elección
    await sdk(b1).selectOption("apkc-34");
    await a1.reload();await abrirPanel(a1);
    assert.equal(await sdk(a1).inputValue(),"");
    await sdk(a1).selectOption("google-34");

    await c.setOffline(true);
    for(const [p,id] of [[a1,"google-34"],[b1,"apkc-34"]]){
      await p.reload();await abrirPanel(p);
      assert.equal(await sdk(p).inputValue(),id);
    }
    for(const [p,id,proveedor] of [[a1,a.identidad.id,"google-34"],[b1,b.identidad.id,"apkc-34"]]){
      await compilar(p).click();
      await estado(p).filter({hasText:"APK de prueba verificado."}).waitFor({timeout:90000});
      const fila=await p.evaluate(async(id)=>{
        const db=await new Promise((ok,no)=>{
          const r=indexedDB.open("apkc-studio:apks-verificadas-copia");r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);
        });
        try {
          return await new Promise((ok,no)=>{
            const r=db.transaction("ultimas").objectStore("ultimas").get(id);
            r.onsuccess=()=>ok({id:r.result.proyecto,sdk:r.result.sdk,bytes:r.result.blob.size});
            r.onerror=()=>no(r.error);
          });
        }finally{db.close();}
      },id);
      assert.equal(fila.id,id);assert.equal(fila.sdk,proveedor);assert.ok(fila.bytes>0);
    }

    const elegir=async(p,rel)=>{
      const selector=p.locator("#archivos");
      await selector.selectOption(rel);
      await p.waitForFunction(()=>!document.querySelector("#archivos").disabled && !document.querySelector("#texto").hidden);
    };
    const fuentes=a1.locator("#archivos");
    const java=(await fuentes.locator("option").evaluateAll(xs=>xs.map(x=>x.value))).find(x=>x.endsWith(".java"));
    assert.ok(java);
    await elegir(a1,java);
    const campo=a1.locator("#texto"), original=await campo.inputValue();
    await campo.fill(original+"\n// borrador sin escribir\n");
    await elegir(a1,"AndroidManifest.xml");
    assert.equal(await compilar(a1).isDisabled(),true);
    assert.equal(await a1.locator("#exportar-copia").isDisabled(),true);
    const apkAnterior=a1.getByRole("button",{name:"Descargar APK anterior",exact:true});
    await apkAnterior.waitFor({state:"visible"});
    const recibido=a1.waitForEvent("download");
    await apkAnterior.click();
    const descargado=await recibido;
    assert.match(descargado.suggestedFilename(),/^com\.prueba\.alfa-debug\.apk$/);
    assert.equal(await descargado.failure(),null);
    const bytesAntes=await readFile(await descargado.path());
    const bytesCache=await a1.evaluate(async(id)=>{
      const m=await import("./build-copia-opfs.mjs");
      const apk=await m.localizarUltimoApkDeCopia(id);
      const blob=await m.leerApkCompiladoDeCopia(id,apk);
      return [...new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()))];
    },a.identidad.id);
    assert.equal(createHash("sha256").update(bytesAntes).digest("hex"),Buffer.from(bytesCache).toString("hex"));
    assert.ok(bytesAntes.length>0);
    await elegir(a1,java);
    assert.equal(await campo.inputValue(),original+"\n// borrador sin escribir\n");
    await a1.getByRole("button",{name:"Descartar mi borrador",exact:true}).click();
    await a1.waitForFunction(original=>document.querySelector("#texto").value===original &&
      !document.querySelector("#compilar-copia").disabled,original);
    console.log("PASS: el borrador inactivo bloquea compilar; se descarga el APK anterior sin escribir fuentes");
    await inicio.evaluate(()=>ponerJar("apkc-34","borrar"));
    await b1.reload();await abrirPanel(b1);
    assert.match(await estado(b1).textContent(),/El SDK guardado no está disponible/);
    assert.equal(await sdk(b1).inputValue(),"");
    assert.ok(await compilar(b1).isDisabled());
    assert.equal(await b1.evaluate(k=>localStorage.getItem(k),b.ajustesSdk),"apkc-34");
    assert.equal(await a1.evaluate(k=>localStorage.getItem(k),a.ajustesSdk),"google-34");

    // Mismo tamaño no basta para restaurar una preferencia; el JAR se valida.
    await c.setOffline(false);
    await inicio.evaluate(()=>ponerJar("apkc-34","corrupto"));
    await c.setOffline(true);
    await b1.reload();await abrirPanel(b1);
    assert.equal(await sdk(b1).inputValue(),"");assert.ok(await compilar(b1).isDisabled());
    assert.equal(await sdk(b1).locator('option[value="apkc-34"]').count(),0);
    await sdk(b1).selectOption("google-34");
    assert.equal(await b1.evaluate(k=>localStorage.getItem(k),b.ajustesSdk),"google-34");
    assert.deepEqual(await inicio.evaluate(async()=>{
      const d=await (await navigator.storage.getDirectory()).getDirectoryHandle("proyecto");
      return [await (await (await d.getFileHandle("legacy.txt")).getFile()).text(),
        localStorage.getItem("apkc-studio:sdk:/proyecto")];
    }),["LEGACY","preferencia legacy"]);
    console.log("PASS: SDK por proyecto sin conexión; dos JAR reales usados, selección ausente o dañada no se sustituye y legacy intacto");
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
