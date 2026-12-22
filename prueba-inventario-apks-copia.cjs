const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,extname,sep}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
  const raiz=resolve(__dirname);
  const servidor=createServer(async(req,res)=>{
    const rel=new URL(req.url,"http://localhost").pathname;
    if(rel==="/fixture.html")return res.writeHead(200,{"Content-Type":"text/html"}).end("<main id='inventario'></main>");
    const f=resolve(raiz,"."+rel);
    if(!f.startsWith(raiz+sep)||![".js",".mjs",".json"].includes(extname(f)))return res.writeHead(404).end();
    try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(f));}
    catch{res.end();}
  });
  await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME||"/usr/bin/chromium",args:["--no-sandbox"]});
    const ctx=await browser.newContext(process.env.APKC_PRUEBA_TACTIL?{viewport:{width:390,height:720},hasTouch:true,isMobile:true,acceptDownloads:true}:{acceptDownloads:true});
    const url="http://127.0.0.1:"+servidor.address().port+"/";
    await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
    const p=await ctx.newPage();await p.goto(url+"fixture.html");
    const seed=await p.evaluate(async()=>{
      const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
      const {recuperarApkVerificado}=await import("./apk-copia-registro.mjs");
      const {hashSha256}=await import("./ultima-apk.js");
      const a=await crearProyectoEditablePlantilla({nombre:"Fixture uno",paquete:"com.fixture.app",plantilla:"hola",api:34});
      const b=await crearProyectoEditablePlantilla({nombre:"Fixture dos",paquete:"com.fixture.app",plantilla:"hola",api:34});
      // Son registros sintéticos, no APK ejecutables ni prueba de firma. Se
      // usa recuperación real para comprobar persistencia y huella en IDB.
      await recuperarApkVerificado(a);
      async function publicar(c,datos,pub=crypto.randomUUID()){
        const bd=await new Promise((ok,no)=>{const r=indexedDB.open("apkc-studio:apks-verificadas-copia",1);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
        const sha256=await hashSha256(datos);
        try{await new Promise((ok,no)=>{
          const tx=bd.transaction("ultimas","readwrite");tx.oncomplete=ok;tx.onabort=()=>no(tx.error);
          tx.objectStore("ultimas").put({version:1,proyecto:c.identidad.id,paquete:c.identidad.package,
            ruta:c.ultimaApk,solicitud:"b1-1234567890abcdef",sha256,bytes:datos.length,publicacion:pub,
            revisionProyecto:"a".repeat(64),sdk:"google-34",blob:new Blob([datos],{type:"application/vnd.android.package-archive"})});
        });}finally{bd.close();}
        return sha256;
      }
      globalThis.fixture={a,b,publicar,datosA:new Uint8Array([1,2,3]),datosB:new Uint8Array([4,5,6])};
      const ha=await publicar(a,fixture.datosA),hb=await publicar(b,fixture.datosB);
      return {ha,hb};
    });
    const montar=()=>p.evaluate(async()=>{
      const {crearInventarioApksCopia}=await import("./inventario-apks-copia.mjs");
      const {montarInventarioApksCopia}=await import("./panel-inventario-apks-copia.mjs");
      const {registrar}=await import("./instaladas.js");
      const {conBloqueoInstaladas}=await import("./instaladas-sesion.js");
      const root=await navigator.storage.getDirectory();
      async function archivo(ruta,crear=false){
        const partes=ruta.slice(1).split("/");let dir=root;
        for(const seg of partes.slice(0,-1))dir=await dir.getDirectoryHandle(seg,{create:crear});
        return dir.getFileHandle(partes.at(-1),{create:crear});
      }
      const hospedador={
        async leer(ruta){try{return {tipo:"contenido",bytes:new Uint8Array(await (await (await archivo(ruta)).getFile()).arrayBuffer())};}
          catch(e){if(e.name==="NotFoundError")return {tipo:"contenido",bytes:null};throw e;}},
        async escribir(ruta,bytes){const w=await (await archivo(ruta,true)).createWritable();await w.write(bytes);await w.close();return {tipo:"escrito"};},
      };
      if(globalThis.fixture)await registrar({hospedador,sesion:"fixture",bytes:fixture.datosA,
        modelo:{paquete:"com.fixture.app",actividad:".Main",nombre:"Fixture instalada"},conBloqueo:conBloqueoInstaladas});
      const inv=crearInventarioApksCopia({instaladas:{hospedador,sesion:"fixture",conBloqueo:conBloqueoInstaladas}});
      globalThis.abrirInv=[];
      globalThis.panel=montarInventarioApksCopia(document.querySelector("#inventario"),{inventario:inv,
        abrir:async(dato,f)=>abrirInv.push({sha:dato.sha256,tipo:f.tipo,bytes:[...new Uint8Array(await dato.blob.arrayBuffer())]})});
      await panel.refrescar();
    });
    await montar();
    assert.equal(await p.locator("[data-sha]").count(),2);
    assert.equal(await p.locator("[data-sha='"+seed.ha+"'] [data-accion='abrir']").count(),2);
    const descargar=p.locator("[data-sha='"+seed.ha+"']").getByRole("button",{name:"Exportar Última compilación de Fixture uno"});
    const evento=p.waitForEvent("download");await descargar.click();
    const descarga=await evento;
    assert.equal(descarga.suggestedFilename(),"com.fixture.app-"+seed.ha.slice(0,12)+".apk");
    assert.deepEqual([...await readFile(await descarga.path())],[1,2,3]);
    await p.locator("[data-sha='"+seed.ha+"']").getByRole("button",{name:"Abrir Instalada · Fixture instalada"}).click();
    await p.waitForFunction(()=>abrirInv.length===1);
    assert.deepEqual(await p.evaluate(()=>abrirInv),[{sha:seed.ha,tipo:"instalada",bytes:[1,2,3]}]);
    await p.evaluate(()=>fixture.publicar(fixture.a,new Uint8Array([9,9,9])));
    await p.locator("[data-sha='"+seed.ha+"']").getByRole("button",{name:"Abrir Última compilación de Fixture uno"}).click();
    await p.getByRole("status").filter({hasText:"No se pudo usar esa APK"}).waitFor();
    assert.equal(await p.evaluate(()=>abrirInv.length),1);
    await p.getByRole("button",{name:"Actualizar",exact:true}).click();
    await p.waitForFunction(()=>document.querySelectorAll("[data-sha]").length===3);
    await p.reload();await montar();
    assert.equal(await p.locator("[data-sha]").count(),3);
    await p.evaluate(()=>panel.desmontar());
    assert.equal(await p.locator("section").count(),0);
    console.log("Inventario navegador: IDB + OPFS reales, deduplicación, exportación exacta, callback apertura, obsolescencia, recarga y desmontaje OK.");
    await ctx.close();
  }finally{await browser?.close();await new Promise(r=>servidor.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
