const assert=require("node:assert/strict");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,dirname,extname,sep}=require("node:path");
const {createServer}=require("node:http");
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const {chromium}=require("playwright");
(async()=>{
 const dist=await realpath(process.argv[2]);
 const gotool=process.env.GOROOT;
 assert(gotool,"Define GOROOT para wasm_exec.js del paquete");
 const shell=[...(await readFile(resolve(__dirname,"sw.js"),"utf8")).match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map(m=>m[1]).filter(r=>/\.(?:js|mjs)$/.test(r));
 const prefix="/apkc-studio/";
 let dev,staticServer,browser;
 try{
  const reserva=createServer();
  await new Promise(r=>reserva.listen(0,"127.0.0.1",r));
  const port=reserva.address().port;await new Promise(r=>reserva.close(r));
  dev=spawn(process.execPath,[resolve(__dirname,"servidor.js"),String(port)],{
   cwd:__dirname,env:{...process.env,STUDIO_HOST:"127.0.0.1",GOROOT:gotool,APKC_WASM:resolve(dist,"apkc.wasm")},stdio:["ignore","pipe","pipe"]
  });
  const listo=new Promise((r,j)=>{dev.stdout.on("data",b=>{if(String(b).includes("apkc-studio en"))r();});dev.once("exit",c=>j(Error("servidor terminó "+c)));});
  dev.stderr.on("data",b=>process.stderr.write(b));
  await Promise.race([listo,new Promise((_,j)=>setTimeout(()=>j(Error("servidor no inició")),5000).unref())]);
  const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".json":"application/json",".css":"text/css",".wasm":"application/wasm"};
  staticServer=createServer(async(req,res)=>{
    const p=new URL(req.url,"http://127.0.0.1").pathname;if(!p.startsWith(prefix))return res.writeHead(404).end();
    const f=resolve(dist,p.slice(prefix.length)||"index.html");
    if(!f.startsWith(dist+sep))return res.writeHead(404).end();
    try{const bytes=await readFile(f);res.writeHead(200,{"Content-Type":mime[extname(f)]||"application/octet-stream","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(bytes);}
    catch{if(!res.headersSent)res.writeHead(404);res.end();}
  });
  await new Promise(r=>staticServer.listen(0,"127.0.0.1",r));
  browser=await chromium.launch({executablePath:process.env.CHROME});
  for(const [tipo,url] of [["dev","http://127.0.0.1:"+port+"/"],["publicado","http://127.0.0.1:"+staticServer.address().port+prefix]]){
    for(const touch of [false,true]){
      const ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{viewport:{width:1366,height:900}});
      await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
      const p=await ctx.newPage(),errors=[];
      p.on("pageerror",e=>errors.push(e.message));
      await p.goto(url);
      await p.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
      const cached=await p.evaluate(async shell=>{
        const keys=await caches.keys(),results={};
        for(const r of shell){
          const uri=new URL(r,location.href).href;
          for(const k of keys){const found=await (await caches.open(k)).match(uri);if(found){
            const bytes=await found.arrayBuffer();results[r]=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");break;
          }}
        }
        return results;
      },shell);
      assert.equal(Object.keys(cached).length,shell.length);
      const {createHash}=require("node:crypto");
      for(const r of shell){
        const f=tipo==="publicado"||r==="./wasm_exec.js"?resolve(dist,r):resolve(__dirname,r);
        const expected=createHash("sha256").update(await readFile(f)).digest("hex");
        assert.equal(cached[r],expected,tipo+" "+r);
      }
      await ctx.setOffline(true);
      await p.reload();
      await p.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
      await p.locator("#crear-proyecto").waitFor({state:"visible"});
      const exports=await p.evaluate(async()=>Object.keys(await import("./recursos-diseno-copia.mjs")));
      assert(exports.includes("crearLectorValoresDiseno"));
      const modulosBorrador=await p.evaluate(async()=>[
        typeof (await import("./borradores-uuid.mjs")).abrirBorradoresUuid,
        typeof (await import("./panel-borradores-uuid.mjs")).montarPanelBorradoresUuid,
      ]);
      assert.deepEqual(modulosBorrador,["function","function"],tipo+" módulos privados disponibles sin conexión");
      const id=await p.evaluate(async()=>{
        const {zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
        const enc=s=>new TextEncoder().encode(s);
        const manifest='<manifest package="com.ejemplo.offline" xmlns:a="http://schemas.android.com/apk/res/android"><uses-sdk a:minSdkVersion="21" a:targetSdkVersion="34"/><application/></manifest>';
        const zip=zipDelArbol([["AndroidManifest.xml",enc(manifest)],["res/raw/nota.txt",enc("Base offline")]]);
        return (await importarProyectoEditableZip(new Blob([zip]),{nombre:"Respaldo offline",api:34})).identidad.id;
      });
      p.on("dialog",d=>d.type()==="beforeunload"?d.accept():d.dismiss());
      await p.goto(url+"editor-copia.html#"+id);
      await p.locator("#borradores-privados-copia").waitFor();
      await p.locator("#archivos").selectOption("res/raw/nota.txt");
      await p.locator("#texto").fill("Cambio offline");
      await p.locator("#estado-borradores-privados").filter({hasText:"Borrador privado confirmado"}).waitFor();
      await p.reload();
      const recuperar=p.getByRole("button",{name:"Recuperar borrador: res/raw/nota.txt"});
      await recuperar.waitFor();
      if(touch)await recuperar.tap();else await recuperar.click();
      await p.waitForFunction(()=>document.querySelector("#texto").value==="Cambio offline");
      assert.equal(await p.locator("#guardar").isDisabled(),false);
      const fuente=await p.evaluate(async()=>{
        const {abrirProveedorEditorCopia}=await import("./proveedor-editor-copia.mjs");
        const x=await abrirProveedorEditorCopia(location.hash.slice(1));
        const f=await x.archivos.fs.leer(x.archivos.ruta("res/raw/nota.txt"));
        return new TextDecoder().decode(f.bytes);
      });
      assert.equal(fuente,"Base offline",tipo+" fuente guardada sin cambios");
      assert.deepEqual(errors,[]);
      console.log(JSON.stringify({tipo,touch,modulosCache:shell.length,offline:true,estilos:true}));
      await ctx.close();
    }
  }
 }finally{
  if(browser)await browser.close();
  if(staticServer)await new Promise(r=>staticServer.close(r));
  if(dev&&dev.exitCode===null){dev.kill();await once(dev,"exit");}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
