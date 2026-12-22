const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
(async()=>{
  const [dist,apkA,apkB]=process.argv.slice(2).map(x=>resolve(x));
  const paqueteEsperado=process.argv[5]||"com.fixture.apkc.a62";
  const probarLog=process.argv[6]==="--log";
  const datosA=await readFile(apkA),datosB=await readFile(apkB);
  const sha=b=>createHash("sha256").update(b).digest("hex");
  const ha=sha(datosA),hb=sha(datosB);assert.notEqual(ha,hb);
  const tipos={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm",".png":"image/png"};
  const server=createServer(async(req,res)=>{
    const p=new URL(req.url,"http://localhost").pathname;
    const prefijo="/apkc-studio/";
    if(!p.startsWith(prefijo))return res.writeHead(404).end();
    const f=resolve(dist,p.slice(prefijo.length)||"index.html");
    if(!f.startsWith(dist+sep))return res.writeHead(404).end();
    try {
      const datos=await readFile(f);
      return res.writeHead(200,{"Content-Type":tipos[extname(f)]||"application/octet-stream",
        "Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(datos);
    } catch {}
    res.writeHead(404).end();
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const ctx=await browser.newContext(process.env.APKC_PRUEBA_TACTIL?
      {viewport:{width:390,height:720},hasTouch:true,isMobile:true,acceptDownloads:true}:{acceptDownloads:true});
    const url="http://127.0.0.1:"+server.address().port+"/apkc-studio/";
    await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
    const errores=[];
    await ctx.addInitScript(()=>{
      const Original=window.Worker;globalThis.modelosA62=[];globalThis.workersA62=0;
      window.textosA62=new Map();window.dibujosA62=0;const proto=CanvasRenderingContext2D.prototype,
        originalTexto=proto.fillText,originalClear=proto.clearRect,
        guest=c=>c.getAttribute("aria-label")==="Pantalla Android compartida";
      proto.clearRect=function(...a){if(guest(this.canvas))textosA62.clear();return originalClear.apply(this,a)};
      proto.fillText=function(t,x,y,...a){if(guest(this.canvas)){
        dibujosA62++;const tr=this.getTransform(),m=this.measureText(String(t));if(this.textAlign==="left"||this.textAlign==="start")x+=m.width/2;
        y+=(m.actualBoundingBoxDescent-m.actualBoundingBoxAscent)/2;
        textosA62.set(String(t),[(tr.a*x+tr.c*y+tr.e)/this.canvas.width,(tr.b*x+tr.d*y+tr.f)/this.canvas.height]);
      }return originalTexto.call(this,t,x,y,...a)};
      window.Worker=class extends Original{
        constructor(...args){super(...args);workersA62++;
          this.addEventListener("message",({data})=>{
            if(data.tipo==="android-sesion-v1"&&typeof data.consola==="string")modelosA62.push(data.consola);
          });
        }
      };
    });
    const home=await ctx.newPage();await home.goto(url);
    await home.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
    await ctx.setOffline(true);
    const [p]=await Promise.all([ctx.waitForEvent("page"),home.locator("#abrir-biblioteca-apks").click()]);
    p.on("pageerror",e=>errores.push(e.message));
    await p.getByText("No hay APK verificadas.",{exact:true}).waitFor();
    const importar=async(nombre,buffer,mensaje)=>{
      await p.locator("#archivo-apk").setInputFiles({name:nombre,mimeType:"application/vnd.android.package-archive",buffer});
      await p.getByRole("button",{name:"Importar APK",exact:true}).click();
      await p.locator("#estado-biblioteca").filter({hasText:mensaje}).waitFor();
    };
    await importar("falsa.apk",Buffer.from("no zip"),"No se pudo importar");
    await importar("version-a.apk",datosA,"APK importada.");
    await p.locator("[data-sha='"+ha+"']").waitFor();
    await importar("copia-renombrada.apk",datosA,"Esta APK ya está");
    await p.locator("[data-sha='"+ha+"']").waitFor();
    assert.equal(await p.locator("[data-sha]").count(),1);
    await importar("version-b.apk",datosB,"APK importada.");
    await p.locator("[data-sha='"+hb+"']").waitFor();assert.equal(await p.locator("[data-sha]").count(),2);
    assert.equal(await p.evaluate(()=>workersA62),0,"importación no ejecuta código");
    const filaA=p.locator("[data-sha='"+ha+"']"),filaB=p.locator("[data-sha='"+hb+"']");
    const descargar=p.waitForEvent("download");
    await filaA.getByRole("button",{name:"Exportar Importada · version-a.apk"}).click();
    assert.deepEqual(await readFile(await (await descargar).path()),datosA);
    await filaA.getByRole("button",{name:"Abrir Importada · version-a.apk"}).click();
    await p.getByText("Android en ejecución",{exact:true}).waitFor({timeout:120000});
    const modelo=()=>p.evaluate(async()=>{const {modeloDeSalida}=await import("./vista-previa.js");return modeloDeSalida(modelosA62.at(-1));});
    const mA=await modelo();assert.equal(mA.paquete,paqueteEsperado);assert.match(JSON.stringify(mA),/Pulsos: 0/);
    const lienzo=p.locator("#montaje-emulador canvas");
    await p.waitForFunction(()=>[...textosA62.keys()].some(x=>/^(pulsar|sumar)$/i.test(x)));
    const punto=await p.evaluate(()=>[...textosA62].find(([x])=>/^(pulsar|sumar)$/i.test(x))[1]);
    const caja=await lienzo.boundingBox(),pos={x:caja.width*punto[0],y:caja.height*punto[1]};
    if(process.env.APKC_PRUEBA_TACTIL)await lienzo.tap({position:pos});else await lienzo.click({position:pos});
    await p.waitForFunction(()=>/Pulsos: 1/.test(modelosA62.at(-1)||""),null,{timeout:20000});
    const workers=await p.evaluate(()=>workersA62);
    const montajes=()=>p.evaluate(async()=>{
      const root=await navigator.storage.getDirectory();
      try{const dir=await root.getDirectoryHandle("emuladores-temporales");let n=0;for await(const h of dir.values())n++;return n;}
      catch(e){if(e.name==="NotFoundError")return 0;throw e;}
    });
    assert.equal(await montajes(),1);
    await p.getByRole("button",{name:"Biblioteca",exact:true}).click();
    const dibujosAntes=await p.evaluate(()=>dibujosA62);
    await p.waitForTimeout(250);
    assert.equal(await p.evaluate(()=>dibujosA62),dibujosAntes,"no pintar canvas Android oculto");
    await p.getByRole("button",{name:"Android",exact:true}).click();
    assert.equal(await p.evaluate(()=>workersA62),workers);
    assert.match(JSON.stringify(await modelo()),/Pulsos: 1/);
    await p.getByRole("button",{name:"Biblioteca",exact:true}).click();
    await filaB.getByRole("button",{name:"Abrir Importada · version-b.apk"}).click();
    await p.getByText("Android en ejecución",{exact:true}).waitFor({timeout:120000});
    const mB=await modelo();assert.equal(mB.paquete,mA.paquete);assert.match(JSON.stringify(mB),/Pulsos: 0/);
    assert.equal(await montajes(),1,"el montaje de A fue retirado antes de abrir B");
    if(probarLog){
      const registro=p.locator(".apkc-registro-invitado");
      await registro.locator("summary").click();
      await registro.locator("pre").getByText(/REGISTRO_INICIO/).waitFor();
      assert.match(await registro.locator("pre").innerText(),/REGISTRO_INICIO/);
      await registro.locator("summary").click();
    }
    await p.getByRole("button",{name:"Cerrar Android",exact:true}).click();
    await p.getByText("Android cerrado",{exact:true}).waitFor();
    await p.waitForFunction(async()=>{
      const root=await navigator.storage.getDirectory();
      try{const d=await root.getDirectoryHandle("emuladores-temporales");for await(const h of d.values())return false;return true;}
      catch(e){if(e.name==="NotFoundError")return true;throw e;}
    });
    assert.equal(await montajes(),0,"al cerrar se retira el montaje efímero");
    await p.getByRole("button",{name:"Biblioteca",exact:true}).click();
    await filaA.getByText(mA.paquete,{exact:true}).waitFor();
    await filaB.getByText(mB.paquete,{exact:true}).waitFor();
    await filaA.getByRole("button",{name:"Eliminar Importada · version-a.apk"}).click();
    await p.getByRole("dialog").getByRole("button",{name:"Cancelar",exact:true}).click();
    await filaA.waitFor();
    await filaA.getByRole("button",{name:"Eliminar Importada · version-a.apk"}).click();
    await p.getByRole("dialog").getByRole("button",{name:"Eliminar",exact:true}).click();
    await filaA.waitFor({state:"detached"});await filaB.waitFor();
    await p.reload();await filaB.waitFor();assert.equal(await filaA.count(),0);
    const carrera=await p.evaluate(async bytes=>{
      const {abrirBibliotecaApks}=await import("./biblioteca-apks-registro.mjs");
      const x=abrirBibliotecaApks(),y=abrirBibliotecaApks();
      const importacion=()=>new File([new Uint8Array(bytes)],"fixture-reimportada.apk");
      const [a,b]=await Promise.all([x.importar(importacion()),y.importar(importacion())]);
      const planViejo=x.planEliminar(a.fuente),planActual=y.planEliminar(b.fuente);
      let sinPermiso=false,obsoleto=false;
      try{await x.eliminar(planViejo);}catch{sinPermiso=true;}
      await y.eliminar(planActual,{confirmado:true});
      const nueva=await y.importar(importacion());
      try{await x.eliminar(planViejo,{confirmado:true});}catch{obsoleto=true;}
      const conservada=(await x.listar()).fuentes.some(f=>f.publicacion===nueva.fuente.publicacion);
      await y.eliminar(y.planEliminar(nueva.fuente),{confirmado:true});
      return {cambios:[a.cambio,b.cambio].sort(),sinPermiso,obsoleto,conservada};
    },[...datosA]);
    assert.deepEqual(carrera,{cambios:["importada","sin-cambios"],sinPermiso:true,obsoleto:true,conservada:true});
    await importar("version-a.apk",datosA,"APK importada.");
    await filaA.waitFor();
    const lote=await p.evaluate(async ({ha,hb,bytes})=>{
      const {abrirBibliotecaApks}=await import("./biblioteca-apks-registro.mjs");
      const x=abrirBibliotecaApks(),y=abrirBibliotecaApks();
      const datos=(await x.listar()).fuentes,a=datos.find(f=>f.sha256===ha),b=datos.find(f=>f.sha256===hb);
      const plan=x.planEliminarLote([a,b]);
      let rechazado=false,mezcla=false,sinPermiso=false;
      try{x.planEliminarLote([a,{...b,tipo:"compilacion"}]);}catch{mezcla=true;}
      try{await x.eliminarLote(plan);}catch{sinPermiso=true;}
      await y.eliminar(y.planEliminar(a),{confirmado:true});
      const nueva=await y.importar(new File([new Uint8Array(bytes)],"version-a.apk"));
      try{await x.eliminarLote(plan,{confirmado:true});}catch{rechazado=true;}
      const vigentes=(await y.listar()).fuentes;
      return {rechazado,mezcla,sinPermiso,
        conservadas:vigentes.some(f=>f.publicacion===nueva.fuente.publicacion)&&vigentes.some(f=>f.publicacion===b.publicacion)};
    },{ha,hb,bytes:[...datosA]});
    assert.deepEqual(lote,{rechazado:true,mezcla:true,sinPermiso:true,conservadas:true});
    await p.getByRole("button",{name:"Actualizar",exact:true}).click();
    const marcarA=filaA.getByRole("checkbox",{name:"Seleccionar para eliminar version-a.apk"});
    const marcarB=filaB.getByRole("checkbox",{name:"Seleccionar para eliminar version-b.apk"});
    await marcarA.check();await marcarB.check();
    const borrar=p.getByRole("button",{name:"Eliminar seleccionadas (2)",exact:true});
    await borrar.click();
    await p.getByRole("dialog").getByRole("heading",{name:"Eliminar 2 importaciones"}).waitFor();
    await p.getByRole("dialog").getByRole("button",{name:"Cancelar"}).click();
    await filaA.waitFor();await filaB.waitFor();
    await borrar.click();await p.getByRole("dialog").getByRole("button",{name:"Eliminar",exact:true}).click();
    await p.getByText("No hay APK verificadas.",{exact:true}).waitFor();
    await p.reload();await p.getByText("No hay APK verificadas.",{exact:true}).waitFor();
    assert.deepEqual(errores,[]);
    console.log("PASS Biblioteca: rechazo ZIP, dos APK reales del mismo paquete, deduplicación, bytes exportados exactos, Android 0→1, suspensión visual sin reinicio, cambio explícito SHA, cancelación/eliminación, lote atómico, carrera obsoleta y persistencia.\nPASS: vista oculta no redibuja, un montaje por sesión y cero temporales al cerrar.");
    await ctx.close();
  } finally {await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
