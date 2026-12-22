const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {realpath,readFile}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const dist=await realpath(process.argv[2]), prefix="/apkc-studio/";
 const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".wasm":"application/wasm",".json":"application/json"};
 const server=createServer(async(req,res)=>{
   const u=new URL(req.url,"http://localhost"),f=resolve(dist,u.pathname.slice(prefix.length)||"index.html");
   if(!u.pathname.startsWith(prefix)||!f.startsWith(dist+sep))return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{"Content-Type":mime[extname(f)]||"application/octet-stream","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(bytes);}
   catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const movil=!!process.env.APKC_PRUEBA_TACTIL, ctx=await browser.newContext(movil?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port+prefix, externas=[], errores=[];
   ctx.on("page",p=>p.on("pageerror",e=>errores.push(e.message)));
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   const a=await ctx.newPage();await a.goto(url);await a.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
   const id="abcdefde-abcd-4abc-8abc-000000000001";
   const manifest='<manifest package="com.ejemplo.app" xmlns:android="http://schemas.android.com/apk/res/android"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
   const valores='\ufeff<resources>\r\n<string name="titulo">Hola 😃</string>\r\n</resources>\r\n';
   const layout='<TextView xmlns:android="http://schemas.android.com/apk/res/android" android:text="@string/titulo"/>';
   const otro='<resources><string name="otro">A</string></resources>';
   const rutaValores="res/values/strings.xml",rutaLayout="res/layout/main.xml",rutaOtro="res/values/otro.xml";
   const rutaArray="res/values/arrays.xml",rutaVariante="res/values-es/arrays.xml",rutaEstilo="res/values/styles.xml",rutaSpinner="res/layout/spinner.xml",rutaPlural="res/values/plurals.xml";
   const arrays='\ufeff<resources>\r\n<string-array name="lista"><item>@string/otro</item></string-array>\r\n<item type="array" name="alias">@array/lista</item>\r\n<string-array name="lista_extra"><item>Otro</item></string-array>\r\n</resources>\r\n';
   const variante='<resources><string-array name="lista"><item>Otro</item></string-array></resources>';
   const estilo='<resources><style name="Tema.Base"><item name="android:entries">@array/lista</item></style></resources>';
   const spinner='<Spinner xmlns:android="http://schemas.android.com/apk/res/android" android:entries="@array/lista"/>';
   const plurales='<resources><plurals name="mensajes"><item quantity="one">@string/otro</item><item quantity="other">Otros</item></plurals><item type="plurals" name="alias_plural">@plurals/mensajes</item></resources>';
   const archivos={"AndroidManifest.xml":manifest,[rutaValores]:valores,[rutaLayout]:layout,[rutaOtro]:otro,"src/Main.java":"class Main { }",
      [rutaArray]:arrays,[rutaVariante]:variante,[rutaEstilo]:estilo,[rutaSpinner]:spinner,[rutaPlural]:plurales};
   await a.evaluate(async({id,archivos})=>{
     const {hospedador}=await import("./pestana.js");
     const {abrirRegistroCopias,crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
     const dir=await navigator.storage.getDirectory(),base=await dir.getDirectoryHandle("proyecto",{create:true});
     for(const [ruta,texto] of Object.entries(archivos)){
       const partes=ruta.split("/");let d=base;for(const p of partes.slice(0,-1))d=await d.getDirectoryHandle(p,{create:true});
       const f=await d.getFileHandle(partes.at(-1),{create:true}),w=await f.createWritable();await w.write(texto);await w.close();
     }
     const registro=await abrirRegistroCopias();
     try{const c=crearCopiaProyectoLegacy({fs:hospedador,registro,generacionActual:()=>"fixture",generarId:()=>id});await c.confirmar(await c.preparar({nombre:"Renombre",build:{minSdk:21,targetSdk:34,compileSdk:34}}));}
     finally{registro.cerrar();}
   },{id,archivos});
   await ctx.setOffline(true);
   const p=await ctx.newPage();await p.goto(url+"consulta-copia.html#"+id);
   await p.getByRole("button",{name:"Abrir copia editable",exact:true}).click();await p.waitForURL(/\/editor-copia\.html#[a-f0-9-]+$/);
   await p.locator("#texto").waitFor({state:"visible"});
   const nuevoId=new URL(p.url()).hash.slice(1);
   const b=await ctx.newPage();await b.goto(p.url());await b.locator("#texto").waitFor({state:"visible"});
   const tocar=l=>movil?l.tap():l.click();
   const sel=async(page,ruta)=>{
     await page.locator("#archivos").selectOption(ruta);
     await page.waitForFunction(()=>!document.querySelector("#archivos").disabled);
   };
   const leer=rel=>a.evaluate(async({id,rel})=>{
     let d=await navigator.storage.getDirectory();for(const tr of ["proyectos",id,...rel.split("/").slice(0,-1)])d=await d.getDirectoryHandle(tr);
     const f=await (await d.getFileHandle(rel.split("/").at(-1))).getFile();
     return new TextDecoder("utf-8",{ignoreBOM:true}).decode(await f.arrayBuffer());
   },{id:nuevoId,rel});
   const verificarOriginales=async()=>{
     assert.equal(await leer(rutaValores),valores);assert.equal(await leer(rutaLayout),layout);
   };
   const preparar=async(tipo,anterior,nuevo)=>{
     await tocar(p.locator("#renombrar-recurso-copia"));await p.locator("#dialogo-renombre-copia").waitFor();
     await p.locator("#tipo-renombre-copia").selectOption(tipo);
     await p.locator("#anterior-renombre-copia").fill(anterior);await p.locator("#nuevo-renombre-copia").fill(nuevo);
     await tocar(p.locator("#revisar-renombre-copia"));
   };
   const abrir=async(tipo="string",anterior="titulo",nuevo="encabezado",cantidad=2,files=2)=>{
     await preparar(tipo,anterior,nuevo);await p.locator("#preview-renombre-copia").waitFor();
     assert.match(await p.locator("#estado-renombre-copia").innerText(),new RegExp(cantidad+" cambios en "+files+" archivos"));
     assert.equal(await p.locator("#cambios-renombre-copia li").count(),files);
   };
   // A dirty document, then a conflict from a real second window, must veto
   // opening the rename tool without dropping the local text.
   await sel(p,rutaValores);
   const visibleValores=valores.replace(/^\uFEFF/,"").replace(/\r\n/g,"\n");
   await p.locator("#texto").fill(visibleValores.replace("Hola","Loca"));
   assert.equal(await p.locator("#renombrar-recurso-copia").isDisabled(),true);
   await sel(b,rutaValores);await b.locator("#texto").fill(visibleValores.replace("Hola","Rema"));
   await tocar(b.locator("#guardar"));await b.getByText("Guardado.",{exact:true}).waitFor();
   await p.waitForFunction(()=>document.querySelector("#archivos").selectedOptions[0]?.textContent.includes("Conflicto"));
   assert.equal(await p.locator("#renombrar-recurso-copia").isDisabled(),true);
   assert.match(await p.locator("#texto").inputValue(),/Loca/);
   assert.equal(await leer(rutaValores),valores.replace("Hola","Rema"));
   await tocar(p.locator("#descartar"));
   await p.waitForFunction(()=>document.querySelector("#texto").value.includes("Rema"));
   await b.locator("#texto").fill(visibleValores);
   await tocar(b.locator("#guardar"));await b.getByText("Guardado.",{exact:true}).waitFor();
   await p.waitForFunction(()=>document.querySelector("#texto").value.includes("Hola")&&!document.querySelector("#renombrar-recurso-copia").disabled);
   await verificarOriginales();
   // Cancellation and a change in an unrelated resource of the observed
   // inventory do not create any partial drafts.
   await abrir();await verificarOriginales();await tocar(p.locator("#cerrar-renombre-copia"));
   await p.locator("#dialogo-renombre-copia").waitFor({state:"hidden"});await verificarOriginales();
   assert.equal(await p.locator("#guardar").isEnabled(),false);
   await abrir();await sel(b,rutaOtro);await b.locator("#texto").fill(otro.replace(">A<",">B<"));
   await tocar(b.locator("#guardar"));await b.getByText("Guardado.",{exact:true}).waitFor();
   assert.equal(await leer(rutaOtro),otro.replace(">A<",">B<"));
   await tocar(p.locator("#aplicar-renombre-copia"));
   await p.getByText(/No se cambió ningún borrador/).waitFor();await verificarOriginales();
   assert.equal(await p.locator("#guardar").isEnabled(),false);
   await tocar(p.locator("#cerrar-renombre-copia"));
   // Applying the fresh plan changes both drafts, no disk write. A batch undo
   // restores both, then explicit per-document save persists exact source.
   await abrir();await tocar(p.locator("#aplicar-renombre-copia"));
   await p.locator("#dialogo-renombre-copia").waitFor({state:"hidden"});await verificarOriginales();
   await sel(p,rutaValores);assert.match(await p.locator("#texto").inputValue(),/name="encabezado"/);
   await sel(p,rutaLayout);assert.match(await p.locator("#texto").inputValue(),/@string\/encabezado/);
   await tocar(p.locator("#deshacer-lote-copia"));await verificarOriginales();
   assert.equal(await p.locator("#texto").inputValue(),layout);
   await abrir();await tocar(p.locator("#aplicar-renombre-copia"));await p.locator("#dialogo-renombre-copia").waitFor({state:"hidden"});
   for(const rel of [rutaValores,rutaLayout]){
     await sel(p,rel);await tocar(p.locator("#guardar"));await p.getByText("Guardado.",{exact:true}).waitFor();
   }
   assert.equal(await leer(rutaValores),valores.replace('name="titulo"','name="encabezado"'));
   assert.equal(await leer(rutaLayout),layout.replace("@string/titulo","@string/encabezado"));
   // Array resource definitions and a style item, with a variant + layout.
   // Existing destination is a hard collision and never exposes Apply.
   const originalesArray=async(esperadoEstilo=estilo)=>{
     assert.equal(await leer(rutaArray),arrays);assert.equal(await leer(rutaVariante),variante);
     assert.equal(await leer(rutaEstilo),esperadoEstilo);assert.equal(await leer(rutaSpinner),spinner);
     assert.equal(await leer(rutaPlural),plurales);
   };
   await preparar("array","lista","lista_extra");
   await p.getByText(/El nuevo nombre ya está declarado/).waitFor();
   assert.equal(await p.locator("#preview-renombre-copia").isVisible(),false);
   await originalesArray();await tocar(p.locator("#cerrar-renombre-copia"));
   await abrir("array","lista","opciones",5,4);await originalesArray();
   await tocar(p.locator("#cerrar-renombre-copia"));await originalesArray();
   await abrir("array","lista","opciones",5,4);
   const estiloB=estilo.replace("Tema.Base","Tema.BasE");
   await sel(b,rutaEstilo);await b.locator("#texto").fill(estiloB);await tocar(b.locator("#guardar"));
   await b.getByText("Guardado.",{exact:true}).waitFor();await originalesArray(estiloB);
   await tocar(p.locator("#aplicar-renombre-copia"));
   await p.getByText(/No se cambió ningún borrador/).waitFor();await originalesArray(estiloB);
   await tocar(p.locator("#cerrar-renombre-copia"));
   await abrir("array","lista","opciones",5,4);await tocar(p.locator("#aplicar-renombre-copia"));
   await p.locator("#dialogo-renombre-copia").waitFor({state:"hidden"});await originalesArray(estiloB);
   await sel(p,rutaEstilo);assert.equal(await p.locator("#texto").inputValue(),estiloB.replace("@array/lista","@array/opciones"));
   await sel(p,rutaSpinner);assert.equal(await p.locator("#texto").inputValue(),spinner.replace("@array/lista","@array/opciones"));
   await tocar(p.locator("#deshacer-lote-copia"));await originalesArray(estiloB);
   assert.equal(await p.locator("#texto").inputValue(),spinner);
   await abrir("array","lista","opciones",5,4);await tocar(p.locator("#aplicar-renombre-copia"));
   await p.locator("#dialogo-renombre-copia").waitFor({state:"hidden"});
   for(const rel of [rutaArray,rutaVariante,rutaEstilo,rutaSpinner]){
     await sel(p,rel);await tocar(p.locator("#guardar"));await p.getByText("Guardado.",{exact:true}).waitFor();
   }
   assert.equal(await leer(rutaArray),arrays.replace('name="lista"','name="opciones"').replace("@array/lista","@array/opciones"));
   assert.equal(await leer(rutaVariante),variante.replace('name="lista"','name="opciones"'));
   assert.equal(await leer(rutaEstilo),estiloB.replace("@array/lista","@array/opciones"));
   assert.equal(await leer(rutaSpinner),spinner.replace("@array/lista","@array/opciones"));

   // Plurals rename changes name and alias, not quantity or string reference.
   await abrir("plurals","mensajes","textos",2,1);assert.equal(await leer(rutaPlural),plurales);
   await tocar(p.locator("#aplicar-renombre-copia"));await p.locator("#dialogo-renombre-copia").waitFor({state:"hidden"});
   await sel(p,rutaPlural);
   assert.equal(await p.locator("#texto").inputValue(),plurales.replace('name="mensajes"','name="textos"').replace("@plurals/mensajes","@plurals/textos"));
   assert.equal(await leer(rutaPlural),plurales);
   await tocar(p.locator("#guardar"));await p.getByText("Guardado.",{exact:true}).waitFor();
   assert.equal(await leer(rutaPlural),plurales.replace('name="mensajes"','name="textos"').replace("@plurals/mensajes","@plurals/textos"));
   // Every source path remains present exactly, no implicit file operation.
   const rutasFinales=await a.evaluate(async id=>{
     const raiz=await navigator.storage.getDirectory(),d=await (await raiz.getDirectoryHandle("proyectos")).getDirectoryHandle(id);
     const lista=[];async function recorrer(dir,prefix){for await(const e of dir.values()){const r=prefix+e.name;if(e.kind==="directory")await recorrer(e,r+"/");else lista.push(r);}}
     await recorrer(d,"");return lista.sort();
   },nuevoId);
   assert.deepEqual(rutasFinales,Object.keys(archivos).sort());
   assert.equal(await leer("AndroidManifest.xml"),manifest);assert.equal(await leer("src/Main.java"),archivos["src/Main.java"]);
   assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
   console.log("Renombre XML offline: dirty/conflict veto, cancel, same-size stale other file, two drafts, batch undo, BOM/CRLF exact explicit save, array variants/style refs/plurals, collision and stale, all paths intact; touch="+movil);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
