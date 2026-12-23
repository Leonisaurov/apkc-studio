const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile}=require("node:fs/promises"),{resolve,sep}=require("node:path"),{chromium}=require("playwright");
(async()=>{
 const s=createServer(async(req,res)=>{
  const p=new URL(req.url,"http://localhost").pathname.slice(1),f=resolve(__dirname,p);
  if(!p)return res.writeHead(200,{"Content-Type":"text/html"}).end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/consulta-copia.css"><main><p id="estado">Fixture</p></main>');
  if(!f.startsWith(__dirname+sep)||!/^[-a-zA-Z0-9_/]+\.(?:mjs|js|css)$/.test(p))return res.writeHead(404).end();
  try{res.writeHead(200,{"Content-Type":p.endsWith(".css")?"text/css":"text/javascript"}).end(await readFile(f));}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>s.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{}),url="http://127.0.0.1:"+s.address().port+"/",externas=[],errores=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const page=await ctx.newPage();page.on("pageerror",e=>errores.push(e.message));await page.goto(url);
  const initial=await page.evaluate(async()=>{
   const {abrirRegistroNuevosV2Fixture}=await import("/registro-proyectos-v2-fixture.mjs"),{zipDelArbol}=await import("/proyecto.js"),{abrirProveedorEditorFixture}=await import("/proveedor-editor-copia-fixture.mjs");
   window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:a=>a.espacio==="apkc-registro-nuevos-v2-fixture-v1"&&a.version===1});
   const e=new TextEncoder(),entries=[["AndroidManifest.xml",e.encode('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.example.storagetest"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>')],["res/raw/a.txt",e.encode("uno")]];
   window.id=(await reg.crearDesdeZip(new Blob([zipDelArbol(entries)]),{nombre:"Inventario",api:34})).id;
   window.host=(await reg.seleccionar(id,2)).host;
   window.proveedor=await abrirProveedorEditorFixture(id);
   return host.consultarCuota();
  });
  assert.equal(initial.revision,0);const panel=page.locator(".cuota-fixture"),press=l=>touch?l.tap():l.click();
  assert.equal(await panel.locator("dl dt").count(),0);await press(panel.locator("summary"));await panel.getByRole("status").filter({hasText:"Inventario verificado"}).waitFor();
  assert.match(await panel.innerText(),/Archivos activos/);assert.match(await panel.innerText(),/2 objetos/);assert.equal(await panel.locator("dl dt").count(),8);
  assert.deepEqual(await page.evaluate(()=>host.consultarCuota()),initial);
  await page.evaluate(async()=>{const f=await host.leerDocumento("res/raw/a.txt");const op=await host.prepararEdicion({revision:f.revision,documento:f.documento,ruta:f.ruta,blob:f.blob,antes:f.datos,datos:new TextEncoder().encode("dos")});await host.confirmar(op);});
  await press(panel.getByRole("button",{name:"Actualizar inventario"}));await panel.getByRole("status").filter({hasText:"Inventario verificado"}).waitFor();
  assert.match(await panel.locator("dl").innerText(),/Revisión guardada\s+1/);assert.match(await panel.locator("dl").innerText(),/Retenidos por el historial\s+1 objetos/);
  assert((await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth))<=1);
  // La selección anterior no revive aunque se restaure la copia. Ocultar
  // o desactivar al invalidar no debe depender de que termine otra lectura.
  await page.evaluate(async()=>{const m=await reg.consultarMetadatos(id);await reg.cambiarPapelera(id,{mover:true,revision:m.revision,nombre:m.identidad.nombre});});
  await panel.waitFor({state:"detached"});
  // Respuesta tardía de una consulta read-only después del cierre: no debe
  // volver a mostrar cifras ni reactivar un panel desmontado.
  await page.evaluate(async foto=>{const {montarCuotaFixture}=await import("/panel-cuota-fixture.mjs");window.pending=[];window.extra=montarCuotaFixture(document.querySelector("main"),{consultar:()=>new Promise(r=>pending.push(r))});window.foto=foto;},initial);
  const extra=page.locator(".cuota-fixture");await press(extra.locator("summary"));await page.waitForFunction(()=>pending.length===1);await press(extra.locator("summary"));await page.evaluate(()=>pending[0](foto));
  assert.equal(await extra.locator("dt").count(),0);await press(extra.locator("summary"));await page.waitForFunction(()=>pending.length===2);await page.evaluate(()=>{extra.dispose();pending[1](foto);});await extra.waitFor({state:"detached"});
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);console.log("PASS cuota fixture: proveedor real, reporte revisado, cero mutación, invalidación y cierre tardío; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>s.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
