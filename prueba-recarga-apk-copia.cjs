const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,extname,sep}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const [dist,apkA,apkB,apkC]=await Promise.all(process.argv.slice(2).map(p=>realpath(p)));
 const prefix="/apkc-studio/",mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",
  ".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname,f=resolve(dist,path.slice(prefix.length)||"index.html");
  if(!path.startsWith(prefix)||!f.startsWith(dist+sep))return res.writeHead(404).end();
  try{const bytes=await readFile(f);res.writeHead(200,{"Content-Type":mime[extname(f)]||"application/octet-stream","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(bytes);}
  catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const movil=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(movil?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
  const url="http://127.0.0.1:"+server.address().port+prefix,externas=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const pub=await ctx.newPage();
  await pub.goto(url);await pub.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
  await ctx.setOffline(true);
  const id=await pub.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    async function guardar(path,contenido){
      let d=root;const partes=path.split("/");
      for(const x of partes.slice(0,-1))d=await d.getDirectoryHandle(x,{create:true});
      const f=await d.getFileHandle(partes.at(-1),{create:true}),w=await f.createWritable();
      await w.write(contenido);await w.close();
    }
    await guardar("proyecto/AndroidManifest.xml",'<manifest package="com.hola.contador" xmlns:android="http://schemas.android.com/apk/res/android"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>');
    await guardar("proyecto/res/raw/nota.txt","FUENTE INTACTA");
    const {hospedador}=await import("./pestana.js");
    const {abrirRegistroCopias,crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
    const registro=await abrirRegistroCopias();let fuente;
    try{
      const copia=crearCopiaProyectoLegacy({fs:hospedador,registro,generacionActual:()=>"fixture"});
      fuente=(await copia.confirmar(await copia.preparar({nombre:"Recarga",build:{minSdk:21,targetSdk:34,compileSdk:34}}))).identidad.id;
    }finally{registro.cerrar();}
    const {prepararProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
    return (await prepararProyectoEditable(fuente)).identidad.id;
  });
  async function publicar(path,revision){
    return pub.evaluate(async({id,bytes,revision})=>{
      const {leerContextoProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const {CATALOGO_SDK,crearSeleccionSdk}=await import("./catalogo-sdk.mjs");
      const {crearSolicitudBuild,crearArtefactoBuild}=await import("./servicio-build.mjs");
      const {publicarApkVerificado}=await import("./apk-copia-registro.mjs");
      const x=await leerContextoProyectoEditable(id),f=CATALOGO_SDK.porId("google-34"),datos=Uint8Array.from(bytes);
      const s=crearSolicitudBuild({proyecto:x.rutas.raiz,revisionProyecto:revision,tipo:"debug",incremental:false,v4:false,
        sdk:{api:34,codename:"14",ruta:CATALOGO_SDK.rutaCanonica(f),
          seleccionSdk:crearSeleccionSdk({...x.identidad.build,proyectoId:x.rutas.raiz,descriptorId:f.id})},
        keystore:{ruta:x.rutas.llavesPrivadas+"/debug.jks",alias:"androiddebugkey"}});
      const art=await crearArtefactoBuild(s,{ruta:x.ultimaApk,bytes:datos});
      return publicarApkVerificado(x,s,art,datos);
    },{id,bytes:[...await readFile(path)],revision:revision.repeat(64)});
  }
  const a=await publicar(apkA,"a");
  const page=await ctx.newPage(),errores=[];
  page.on("pageerror",e=>errores.push(e.message));
  await page.addInitScript(()=>{
    window.workersAndroid=[];window.sesionesAndroid=new Set();window.pintado=new Map();
    const Real=window.Worker;
    window.Worker=class extends Real{
      constructor(...args){super(...args);workersAndroid.push(this);}
      postMessage(m,...args){
        if(m?.tipo==="android-sesion-abrir")sesionesAndroid.add(this);
        return super.postMessage(m,...args);
      }
    };
    const proto=CanvasRenderingContext2D.prototype,fill=proto.fillText,clear=proto.clearRect;
    const esPantalla=c=>c.closest("#montaje-emulador");
    proto.clearRect=function(...a){if(esPantalla(this.canvas))pintado.clear();return clear.apply(this,a);};
    proto.fillText=function(text,x,y,...a){if(esPantalla(this.canvas)){
      const t=this.getTransform(),m=this.measureText(String(text));
      if(this.textAlign==="left"||this.textAlign==="start")x+=m.width/2;
      y+=(m.actualBoundingBoxDescent-m.actualBoundingBoxAscent)/2;
      pintado.set(String(text),[(t.a*x+t.c*y+t.e)/this.canvas.width,(t.b*x+t.d*y+t.f)/this.canvas.height]);
    }return fill.call(this,text,x,y,...a);};
  });
  await page.goto(url+"editor-copia.html#"+id);
  await page.locator("#archivos").waitFor({state:"visible"});
  await page.locator("#compilacion>details>summary").click();
  const probar=page.locator("#abrir-emulador");await probar.waitFor({state:"visible"});
  const click=loc=>movil?loc.tap():loc.click();
  // The editor's source remains open and unchanged; a new publication is
  // written independently through the actual verified build registry.
  await click(probar);
  const dialogo=page.locator("#ventana-android");
  await click(dialogo.getByRole("button",{name:"Abrir APK",exact:true}));
  const canvas=dialogo.locator("canvas"),texto=t=>page.waitForFunction(t=>[...pintado.keys()].some(k=>k.toUpperCase()===t.toUpperCase()),t);
  await texto("Pulsos: 0");
  async function tocar(t){
    const xy=await(await page.waitForFunction(t=>[...pintado.entries()].find(([k])=>k.toUpperCase()===t.toUpperCase())?.[1],t)).jsonValue();
    await canvas.scrollIntoViewIfNeeded();const b=await canvas.boundingBox(),x=b.x+b.width*xy[0],y=b.y+b.height*xy[1];
    if(movil)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
  }
  async function bytesAndroid(){
    return pub.evaluate(async()=>{
      const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle("emuladores-temporales");
      const hashes=[];
      for await(const d of dir.values()){
        const f=await (await d.getFileHandle("app.apk")).getFile();
        hashes.push(Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await f.arrayBuffer())),v=>v.toString(16).padStart(2,"0")).join(""));
      }
      return hashes;
    });
  }
  await tocar("PULSAR");await texto("Pulsos: 1");
  const inicial=await page.evaluate(()=>sesionesAndroid.size);
  assert.deepEqual(await bytesAndroid(),[a.sha256]);
  const cambiar=dialogo.getByRole("button",{name:"Usar última APK guardada",exact:true});
  // A valid registry row can still carry a different real Android package.
  // Its static-manifest preflight must never retire A's live guest.
  await publicar(apkC,"c");await click(cambiar);
  await dialogo.getByText(/El manifiesto de la APK no corresponde a esta copia/).waitFor();
  assert.deepEqual(await bytesAndroid(),[a.sha256]);assert.equal(await page.evaluate(()=>sesionesAndroid.size),inicial);
  await texto("Pulsos: 1");
  const b=await publicar(apkB,"b");assert.notEqual(b.publicacion,a.publicacion);assert.notEqual(b.sha256,a.sha256);
  // Change only the fixture's receipt SHA; the actual registry must reject it.
  await pub.evaluate(async id=>{
    const bd=await new Promise((resolve,reject)=>{const q=indexedDB.open("apkc-studio:apks-verificadas-copia");q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
    await new Promise((resolve,reject)=>{
      const tx=bd.transaction("ultimas","readwrite"),store=tx.objectStore("ultimas"),q=store.get(id);
      q.onsuccess=()=>{window.filaValida=q.result;store.put({...q.result,sha256:"0".repeat(64)});};
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    });bd.close();
  },id);
  await click(cambiar);await dialogo.getByText(/No se pudo verificar la última APK guardada/).waitFor();
  assert.deepEqual(await bytesAndroid(),[a.sha256]);assert.equal(await page.evaluate(()=>sesionesAndroid.size),inicial);
  await pub.evaluate(async()=>{
    const bd=await new Promise((resolve,reject)=>{const q=indexedDB.open("apkc-studio:apks-verificadas-copia");q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
    await new Promise((resolve,reject)=>{const tx=bd.transaction("ultimas","readwrite");tx.objectStore("ultimas").put(filaValida);
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});bd.close();
  });
  await texto("Pulsos: 1");
  // The real verifier can be delayed (storage/digest); cancellation must
  // retire the pending result even when its Promise eventually resolves.
  const demorarLectura=()=>page.evaluate(()=>{
    const original=crypto.subtle.digest.bind(crypto.subtle);
    window.digestPendiente=false;window.digestTerminado=false;
    crypto.subtle.digest=async(...args)=>{
      window.digestPendiente=true;
      await new Promise(resolve=>window.liberarDigest=resolve);
      crypto.subtle.digest=original;
      const r=await original(...args);window.digestTerminado=true;return r;
    };
  });
  await demorarLectura();
  await click(cambiar);await page.waitForFunction(()=>window.digestPendiente);
  await click(dialogo.getByRole("button",{name:"Cancelar cambio de APK",exact:true}));
  await page.evaluate(()=>liberarDigest());await page.waitForFunction(()=>window.digestTerminado);
  assert.equal(await dialogo.getByRole("button",{name:"Reiniciar con esta APK",exact:true}).isVisible(),false);
  assert.deepEqual(await bytesAndroid(),[a.sha256]);assert.equal(await page.evaluate(()=>sesionesAndroid.size),inicial);
  await click(cambiar);
  await dialogo.getByText(new RegExp(b.sha256)).waitFor();
  await click(dialogo.getByRole("button",{name:"Cancelar cambio de APK",exact:true}));
  await texto("Pulsos: 1");
  assert.deepEqual(await bytesAndroid(),[a.sha256]);assert.equal(await page.evaluate(()=>sesionesAndroid.size),inicial);
  // The regular Restart continues to use the exact old bytes, even though
  // the registry has replaced their publication with B.
  await click(cambiar);await dialogo.getByText(new RegExp(b.sha256)).waitFor();
  await click(dialogo.getByRole("button",{name:"Reiniciar Android",exact:true}));
  await texto("Pulsos: 0");
  // The earlier confirmation belonged to the prior session. It cannot
  // replace this fresh restart even though B still exists in the registry.
  await click(dialogo.getByRole("button",{name:"Reiniciar con esta APK",exact:true}));
  await dialogo.getByText(/La sesión cambió/).waitFor();
  assert.deepEqual(await bytesAndroid(),[a.sha256]);assert.equal(await page.evaluate(()=>sesionesAndroid.size),inicial+1);
  await click(cambiar);
  const confirmar=dialogo.getByRole("button",{name:"Reiniciar con esta APK",exact:true});
  await confirmar.waitFor();await click(confirmar);
  await texto("Edit here");
  assert.deepEqual(await bytesAndroid(),[b.sha256]);assert.equal(await page.evaluate(()=>sesionesAndroid.size),inicial+2);
  // No guest restart if the latest publication still has the same digest.
  await click(cambiar);await dialogo.getByText(/mismos bytes/).waitFor();
  assert.equal(await page.evaluate(()=>sesionesAndroid.size),inicial+2);
  // Closing during a real, still-pending digest must ignore its late result.
  await publicar(apkA,"d");await demorarLectura();await click(cambiar);
  await page.waitForFunction(()=>window.digestPendiente);
  await click(dialogo.getByRole("button",{name:"Volver al editor",exact:true}));
  await dialogo.waitFor({state:"hidden"});
  await page.evaluate(()=>liberarDigest());await page.waitForFunction(()=>window.digestTerminado);
  await pub.waitForFunction(async()=>{
    const root=await navigator.storage.getDirectory();
    const dir=await root.getDirectoryHandle("emuladores-temporales");
    for await(const e of dir.values())return false;
    return true;
  });
  assert.equal(await page.evaluate(()=>sesionesAndroid.size),inicial+2);
  const fuente=await pub.evaluate(async id=>{
    let d=await navigator.storage.getDirectory();
    for(const nombre of ["proyectos",id,"res","raw"])d=await d.getDirectoryHandle(nombre);
    return (await(await d.getFileHandle("nota.txt")).getFile()).text();
  },id);
  assert.equal(fuente,"FUENTE INTACTA");assert.deepEqual([errores,externas],[[],[]]);
  console.log("APK verificada: UUID/SHA exactos, paquete ajeno/hash inválido no cierran, cancelar lectura y confirmación conserva A, reinicio A fijado y confirmación caduca, confirmar B, misma SHA no reinicia, cierre concurrente y fuente intacta; touch="+movil);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
