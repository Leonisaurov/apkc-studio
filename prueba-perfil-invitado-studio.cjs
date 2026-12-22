const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,extname,sep}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const [dist,apkA,apkB]=await Promise.all(process.argv.slice(2).map(p=>realpath(p)));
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
    await guardar("proyecto/AndroidManifest.xml",'<manifest package="com.hola.medida" xmlns:android="http://schemas.android.com/apk/res/android"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>');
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
  const hash=require("node:crypto").createHash("sha256").update(await readFile(apkA)).digest("hex");
  const hashB=require("node:crypto").createHash("sha256").update(await readFile(apkB)).digest("hex");
  const page=await ctx.newPage(),errores=[];
  page.on("pageerror",e=>errores.push(e.message));
  await page.addInitScript(()=>{
    window.wire=[];window.modelos=[];window.fines=[];window.workerId=0;window.retiene=false;
    const proto=Worker.prototype,post=proto.postMessage,terminar=proto.terminate;
    proto.terminate=function(){fines.push(this.wireId);return terminar.call(this);};
    proto.postMessage=function(m,...a){
      this.wireId??=++workerId;
      if(!this.observa){this.observa=true;this.addEventListener("message",({data})=>{
        if(data?.tipo==="android-sesion-v1"&&data.ok&&data.codigo===0&&data.consola){
          for(const linea of String(data.consola).split("\n"))try{const m=JSON.parse(linea);if(m.ejecucion&&m.raiz)modelos.push({worker:this.wireId,modelo:m,lease:data.lease});}catch{}
        }
      });}
      wire.push({worker:this.wireId,tipo:m.tipo,argv:m.argv,perfil:m.perfil});
      if(m.tipo==="raiz")this.raiz=m.raiz;
      if(window.retiene&&m.tipo==="ejecutar"&&m.argv?.includes("--sin-ejecutar")&&m.argv.includes("--variantes-pantalla"))return;
      return post.call(this,m,...a);
    };
    window.pintado=new Map();
    const c=CanvasRenderingContext2D.prototype,fill=c.fillText,clear=c.clearRect;
    c.clearRect=function(...a){if(this.canvas.closest("#montaje-emulador"))pintado.clear();return clear.apply(this,a);};
    c.fillText=function(text,x,y,...a){
      if(this.canvas.closest("#montaje-emulador"))pintado.set(String(text),true);
      return fill.call(this,text,x,y,...a);
    };
  });
  const press=loc=>movil?loc.tap():loc.click(),panel=page.locator("#montaje-emulador"),canvas=panel.locator("canvas");
  const detalles=panel.locator("details.apkc-perfil-invitado"),medida=detalles.getByRole("combobox",{name:"Medida lógica Android"});
  const comprobar=detalles.getByRole("button",{name:"Comprobar perfil"}),confirmar=detalles.getByRole("button",{name:"Reiniciar APK con perfil"}),cancelar=detalles.getByRole("button",{name:"Cancelar perfil"});
  async function mostrar(){if(!await detalles.evaluate(d=>d.open))await press(detalles.locator("summary"));}
  async function ocultar(){if(await detalles.evaluate(d=>d.open))await press(detalles.locator("summary"));}
  const sesion=()=>page.evaluate(()=>modelos.at(-1)?.worker);
  const metrica=(med,n)=>page.waitForFunction(({med,n})=>{
    const m=modelos.at(-1)?.modelo;
    function busca(x){return x?.id==="id/metrics"?x.textoDinamico:(x?.hijos||[]).map(busca).find(Boolean);}
    const texto=busca(m?.raiz);
    return texto?.includes(":"+med+":")&&texto.endsWith(":"+n);
  },{med,n});
  async function pulsar(){
    await ocultar();await canvas.scrollIntoViewIfNeeded();
    const b=await canvas.boundingBox(),p=await page.evaluate(async()=>{
      const c=document.querySelector("#montaje-emulador canvas"),v=await import("./vista-previa.js");
      const {ancho,alto}=c.__espacio,r=v.rectsEscalados(v.modeloConMinimos({...modelos.at(-1).modelo,decorSistema:false}),ancho,alto,null,0,0).find(r=>r.id==="id/pulsar"&&r.oyente);
      return [(r.x+r.ancho/2)/ancho,(r.y+r.alto/2)/alto];
    });
    if(movil)await page.touchscreen.tap(b.x+b.width*p[0],b.y+b.height*p[1]);
    else await page.mouse.click(b.x+b.width*p[0],b.y+b.height*p[1]);
  }
  async function sinTemporales(){
    await page.waitForFunction(async()=>{
      const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("apkc-perfil-preflight",{create:true});
      for await(const _ of d.entries())return false;return true;
    });
  }
  async function shaTemporal(base){
    return page.evaluate(async base=>{
      const d=await(await navigator.storage.getDirectory()).getDirectoryHandle(base);const hashes=[];
      for await(const [,x] of d.entries())if(x.kind==="directory"){
        const b=await(await(await x.getFileHandle("app.apk")).getFile()).arrayBuffer();
        hashes.push(Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join(""));
      }
      return hashes;
    },base);
  }
  async function preflightEnVuelo(){
    const previo=await page.evaluate(()=>wire.length);
    await page.evaluate(()=>{retiene=true;});await press(comprobar);
    const w=await page.waitForFunction(previo=>wire.slice(previo).find(x=>x.argv?.includes("--sin-ejecutar")&&x.argv.includes("--variantes-pantalla"))?.worker,previo);
    return w.jsonValue();
  }
  async function ciclo(origen){
    await metrica("360x640",0);await pulsar();await metrica("360x640",1);
    const anterior=await sesion();await mostrar();await medida.selectOption("960x600");await press(comprobar);
    await confirmar.waitFor({timeout:60000});assert.equal(await sesion(),anterior);await sinTemporales();
    await press(cancelar);await metrica("360x640",1);assert.equal(await sesion(),anterior);
    const w=await preflightEnVuelo();assert.notEqual(w,anterior);assert.deepEqual(await shaTemporal("apkc-perfil-preflight"),[hash]);
    await press(cancelar);await sinTemporales();await page.waitForFunction(w=>fines.includes(w),w);
    assert.equal(await sesion(),anterior);await metrica("360x640",1);
    await page.evaluate(()=>{retiene=false;});
    await press(comprobar);await confirmar.waitFor({timeout:60000});
    await pulsar();await metrica("360x640",2);await mostrar();await press(confirmar);
    await detalles.getByText("Comprobación obsoleta; la sesión no cambió.").waitFor();assert.equal(await sesion(),anterior);
    await press(comprobar);await confirmar.waitFor({timeout:60000});
    if(origen==="editor")await publicar(apkB,"b");
    await press(confirmar);await detalles.getByText("Perfil invitado aplicado.").waitFor({timeout:60000});
    await metrica("960x600",0);assert.notEqual(await sesion(),anterior);
    assert.deepEqual(await shaTemporal("emuladores-temporales"),[hash]);
    await pulsar();await metrica("960x600",1);
    await mostrar();await medida.selectOption("");await press(comprobar);await confirmar.waitFor({timeout:60000});
    await press(confirmar);await detalles.getByText("Perfil invitado aplicado.").waitFor({timeout:60000});
    await metrica("360x640",0);
    assert.deepEqual(await shaTemporal("emuladores-temporales"),[hash]);
    console.log(origen+" exact bytes, isolated canceled preflight, stale refusal, real callback and reset; touch="+movil);
  }
  await page.goto(url+"editor-copia.html#"+id);
  await page.locator("#archivos").waitFor({state:"visible"});
  await page.locator("#compilacion>details>summary").click();
  await press(page.locator("#abrir-emulador"));await press(panel.getByRole("button",{name:"Abrir APK",exact:true}));
  await ciclo("editor");
  // Cancel in-flight preflight by closing the actual editor modal.
  await mostrar();await medida.selectOption("600x960");const desmontado=await preflightEnVuelo();
  await press(page.locator("#cerrar-emulador"));await sinTemporales();
  await page.waitForFunction(w=>fines.includes(w),desmontado);
  await page.waitForFunction(async()=>{const d=await(await navigator.storage.getDirectory()).getDirectoryHandle("emuladores-temporales");for await(const _ of d.entries())return false;return true;});
  assert(await page.evaluate(()=>!document.querySelector("#ventana-android").open));
  await page.goto(url+"biblioteca-apks-copia.html");
  async function importar(path,name){
    await page.locator("#archivo-apk").setInputFiles({name,mimeType:"application/vnd.android.package-archive",buffer:await readFile(path)});
    await press(page.getByRole("button",{name:"Importar APK",exact:true}));
    await page.getByRole("button",{name:"Abrir Importada · "+name}).waitFor();
  }
  await importar(apkA,"medida.apk");await importar(apkB,"invalida.apk");
  await press(page.getByRole("button",{name:"Abrir Importada · medida.apk"}));await ciclo("biblioteca");
  const valida=await sesion();
  await press(panel.getByRole("button",{name:"Cerrar Android",exact:true}));
  await press(page.locator("#ver-biblioteca"));await press(page.getByRole("button",{name:"Abrir Importada · invalida.apk"}));
  await page.waitForFunction(valida=>modelos.at(-1)?.worker!==valida,valida);
  await panel.getByText("Android en ejecución",{exact:true}).waitFor();
  await metrica("360x640",0);assert.deepEqual(await shaTemporal("emuladores-temporales"),[hashB]);
  await pulsar();await metrica("360x640",1);const anterior=await sesion();
  await mostrar();await medida.selectOption("600x960");await press(comprobar);
  await detalles.getByText(/Perfil rechazado; la sesión no cambió/).waitFor({timeout:60000});
  assert.equal(await sesion(),anterior);await metrica("360x640",1);await sinTemporales();
  await press(panel.getByRole("button",{name:"Cerrar Android",exact:true}));
  assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
  console.log("Studio guest profile: project/biblioteca, rejected resources and cleanup, offline touch="+movil);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
