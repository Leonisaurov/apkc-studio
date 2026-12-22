const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");

(async()=>{
  const dist=await realpath(process.argv[2]),prefix="/apkc-studio/";
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
  const server=createServer(async(req,res)=>{
    const rel=new URL(req.url,"http://localhost").pathname;
    const path=resolve(dist,rel.slice(prefix.length)||"index.html");
    if(!rel.startsWith(prefix)||!path.startsWith(dist+sep))return res.writeHead(404).end();
    try{const bytes=await readFile(path);res.writeHead(200,{"Content-Type":mime[extname(path)]||"application/octet-stream","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(bytes);}
    catch{res.writeHead(404).end();}
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const context=await browser.newContext(process.env.APKC_PRUEBA_TACTIL?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
    const url="http://127.0.0.1:"+server.address().port+prefix;
    await context.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
    const a=await context.newPage();await a.goto(url);await a.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
    const ids=await a.evaluate(async()=>{
      const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
      const crear=async(n,p)=>(await crearProyectoEditablePlantilla({nombre:n,paquete:p,plantilla:"hola",api:34})).identidad.id;
      return [await crear("Dependencias A","com.example.depsa"),await crear("Dependencias B","com.example.depsb")];
    });
    const acceso=(id,ruta,bytes)=>a.evaluate(async({id,ruta,bytes})=>{
      return navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
        let d=await (await navigator.storage.getDirectory()).getDirectoryHandle("proyectos");
        d=await d.getDirectoryHandle(id);
        const partes=ruta.split("/");
        try{
          for(const p of partes.slice(0,-1))d=await d.getDirectoryHandle(p,{create:bytes!==undefined});
          const f=await d.getFileHandle(partes.at(-1),{create:bytes!==undefined});
          if(bytes===undefined)return [...new Uint8Array(await (await f.getFile()).arrayBuffer())];
          const w=await f.createWritable();await w.write(new Uint8Array(bytes));await w.close();return true;
        }catch(e){if(e.name==="NotFoundError")return null;throw e;}
      });
    },{id,ruta,bytes});
    const data=s=>[...Buffer.from(s)];
    await acceso(ids[0],"jar/demo.jar",data("jar fixture"));await acceso(ids[0],"lib/arm64-v8a/libdemo.so",[1,2,3]);
    await acceso(ids[0],"res/__deps/demo/values/strings.xml",data("<resources/>"));
    await acceso(ids[1],"jar/otro.jar",data("no mezclar"));
    const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
    await context.setOffline(true);await page.goto(url+"dependencias-copia.html#"+ids[0]);
    await page.getByText("No hay lock guardado. Puedes exportar una propuesta descriptiva.",{exact:true}).waitFor();
    assert.equal(await page.locator("#archivos>li").count(),3);
    assert.match(await page.locator("#nombre-proyecto").innerText(),/Dependencias A/);
    await page.locator("#filtrar").fill("nativa");assert.equal(await page.locator("#archivos>li").count(),1);
    await page.locator("#filtrar").fill("");assert.equal(await page.locator("#archivos>li").count(),3);
    // La mutación posterior a la vista debe invalidar el botón de exportar.
    await acceso(ids[0],"jar/demo.jar",data("jar fixture changed"));
    await page.locator("#exportar-lock").click();await page.getByText(/Los archivos cambiaron/).waitFor();
    assert.equal(await acceso(ids[0],"deps.lock.json"),null);
    const [download]=await Promise.all([page.waitForEvent("download"),page.locator("#exportar-lock").click()]);
    assert.equal(download.suggestedFilename(),"deps.lock.json");
    const downloaded=await readFile(await download.path()),lock=JSON.parse(downloaded);
    assert.equal(lock.archivos.length,3);assert.equal(lock.archivos[0].coordenada,null);
    assert.equal(await acceso(ids[0],"deps.lock.json"),null);
    // Simula reimportar el lock en los archivos del proyecto. No se toca B.
    await acceso(ids[0],"deps.lock.json",[...downloaded]);await page.locator("#actualizar").click();
    await page.getByText("El lock coincide con los archivos guardados.",{exact:true}).waitFor();
    const b=await context.newPage();await b.goto(url+"dependencias-copia.html#"+ids[1]);
    await b.getByText("No hay lock guardado. Puedes exportar una propuesta descriptiva.",{exact:true}).waitFor();
    assert.equal(await b.locator("#archivos>li").count(),1);
    assert.match(await b.locator("#archivos").innerText(),/otro.jar/);
    assert.equal(await acceso(ids[1],"deps.lock.json"),null);
    await page.locator("#archivos summary").first().click();
    await page.getByText(/SHA-256:/).first().waitFor();
    assert.equal(errors.length,0,errors.join("\n"));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    console.log("PASS: inventario dependencias OPFS offline, UUID aislados, propuesta obsoleta rechazada y lock exportado sin escribir");
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
