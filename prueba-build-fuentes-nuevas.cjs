// Gate de producto de A3.5: el Editor UUID real crea ambas fuentes y
// BuildService del paquete fijado compila y firma. Los oráculos externos
// inspeccionan la clase no referenciada y el recurso layout de la APK.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,writeFile,mkdtemp,rm}=require("node:fs/promises");
const {createHash}=require("node:crypto");
const {tmpdir}=require("node:os");
const {resolve,extname,sep,join}=require("node:path");
const {execFileSync}=require("node:child_process");
const {chromium}=require("playwright");
const prefijo="/apkc-studio/";
(async()=>{
 const dist=await realpath(process.argv[2]),jar=await readFile(process.env.GOOGLE_JAR_34);
 assert.equal(jar.length,26361808);
 assert.equal(createHash("sha256").update(jar).digest("hex"),"6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");
 const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".json":"application/json",".wasm":"application/wasm",".css":"text/css",".webmanifest":"application/manifest+json"};
 const server=createServer(async(req,res)=>{
   const ruta=new URL(req.url,"http://localhost").pathname;
   if(!ruta.startsWith(prefijo))return res.writeHead(404).end();
   const rel=ruta.slice(prefijo.length),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Build de fuentes nuevas</title>");
   if(rel==="prueba-google34.jar")return res.writeHead(200,{...headers,"Content-Type":"application/octet-stream"}).end(jar);
   const f=resolve(dist,rel||"index.html");if(!f.startsWith(dist+sep))return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser,tmp;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
   const url="http://127.0.0.1:"+server.address().port+prefijo,externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   const control=await ctx.newPage();control.on("pageerror",e=>errores.push(e.message));await control.goto(url+"control.html");
   const datos=await control.evaluate(async()=>{
     const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js");
     const {importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs"),{CATALOGO_SDK}=await import("./catalogo-sdk.mjs");
     const {files}=buildProject({name:"Fuentes nuevas",package:"com.ejemplo.fuentes",template:"contador",minsdk:"21",targetsdk:"34",button:true});
     delete files[".gitignore"];
     const bytes=Object.entries(files).map(([r,t])=>[r,new TextEncoder().encode(t)]);
     const zip=new Blob([zipDelArbol(bytes)]);
     const a=(await importarProyectoEditableZip(zip,{nombre:"Fuentes A",api:34})).identidad;
     const b=(await importarProyectoEditableZip(zip,{nombre:"Fuentes B",api:34})).identidad;
     const tramos=CATALOGO_SDK.rutaCanonica(CATALOGO_SDK.porId("google-34")).slice(1).split("/");
     let dir=await navigator.storage.getDirectory();
     for(const t of tramos.slice(0,-1))dir=await dir.getDirectoryHandle(t,{create:true});
     const h=await dir.getFileHandle(tramos.at(-1),{create:true}),w=await h.createWritable();
     await w.write(await (await fetch("./prueba-google34.jar")).arrayBuffer());await w.close();
     return {a,b};
   });
   assert.notEqual(datos.a.id,datos.b.id);
   const vista=await ctx.newPage();vista.on("pageerror",e=>errores.push(e.message));await vista.goto(url+"editor-copia.html#"+datos.a.id);
   const campo=vista.locator("#texto"),selector=vista.locator("#archivos"),press=b=>touch?b.tap():b.click();
   await campo.waitFor({state:"visible"});await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
   async function crear(tipo,nombre,rel){
     await press(vista.getByRole("button",{name:"Nuevo archivo",exact:true}));
     const d=vista.getByRole("dialog",{name:"Nuevo archivo"});
     await d.getByLabel("Tipo").selectOption(tipo);await d.getByLabel("Nombre sin extensión").fill(nombre);
     assert.equal(await vista.locator("#ruta-nuevo-archivo-copia").textContent(),rel);
     await press(d.getByRole("button",{name:"Crear archivo",exact:true}));
     await vista.waitForFunction(r=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===r,rel);
   }
   const java="src/com/ejemplo/fuentes/ClaseNueva.java",layout="res/layout/layout_nuevo.xml";
   await crear("java","ClaseNueva",java);assert.match(await campo.inputValue(),/public class ClaseNueva/);
   // No referencia desde MainActivity: el build debe incluir todas las
   // fuentes guardadas, no solo las alcanzables desde una Activity.
   await crear("layout","layout_nuevo",layout);assert.match(await campo.inputValue(),/<LinearLayout/);
   assert.equal(await vista.locator("#guardar").isDisabled(),true);
   const fuentes=await control.evaluate(async({a,b,java,layout})=>{
     const {abrirProveedorEditorCopia}=await import("./proveedor-editor-copia.mjs");
     const uno=await abrirProveedorEditorCopia(a.id),dos=await abrirProveedorEditorCopia(b.id);
     const leer=async(p,r)=>new TextDecoder().decode((await p.archivos.fs.leer(p.archivos.ruta(r))).bytes);
     let d=await navigator.storage.getDirectory();for(const p of ["estado-proyectos",a.id,"creacion-fuente-v1"])d=await d.getDirectoryHandle(p);
     const pendientes=[];for await(const nombre of d.keys())pendientes.push(nombre);
     return {uno:await uno.archivos.listarActual(),dos:await dos.archivos.listarActual(),java:await leer(uno,java),
       layout:await leer(uno,layout),main:await leer(uno,"src/com/ejemplo/fuentes/MainActivity.java"),pendientes};
   },{...datos,java,layout});
   assert(fuentes.uno.includes(java)&&fuentes.uno.includes(layout));assert(!fuentes.dos.includes(java)&&!fuentes.dos.includes(layout));
   assert(!fuentes.main.includes("ClaseNueva")&&!fuentes.main.includes("layout_nuevo"));
   assert.deepEqual(fuentes.pendientes,[]);
   await press(vista.getByText("Compilar APK de prueba",{exact:true}));
   await vista.waitForFunction(()=>!document.querySelector("#sdk-copia").disabled&&[...document.querySelector("#sdk-copia").options].some(o=>o.value==="google-34"),null,{timeout:60000});
   await vista.locator("#sdk-copia").selectOption("google-34");
   await press(vista.getByRole("button",{name:"Compilar",exact:true}));
   await vista.waitForFunction(()=>document.querySelector("#estado-compilar").textContent!=="Compilando y verificando…",null,{timeout:180000});
   assert.equal(await vista.locator("#estado-compilar").textContent(),"APK de prueba verificado.");
   const [descarga]=await Promise.all([vista.waitForEvent("download"),press(vista.getByRole("button",{name:"Descargar APK",exact:true}))]);
   const apk=await descarga.path();
   const firmado=execFileSync(process.env.APKSIGNER||"apksigner",["verify","--verbose",apk],{encoding:"utf8"});
   assert.match(firmado,/Verified using v2 scheme.*: true/);
   const xml=execFileSync(process.env.AAPT2||"aapt2",["dump","xmltree",apk,"--file",layout],{encoding:"utf8"});
   assert.match(xml,/E: LinearLayout/);
   tmp=await mkdtemp(join(tmpdir(),"apkc-nuevas-fuentes-"));
   const dexes=execFileSync("unzip",["-Z1",apk],{encoding:"utf8"}).trim().split("\n").filter(n=>/^classes\d*\.dex$/.test(n));
   assert(dexes.length);let dump="";
   for(const r of dexes){const f=join(tmp,r);await writeFile(f,execFileSync("unzip",["-p",apk,r]));dump+=execFileSync(process.env.DEXDUMP||"dexdump",["-d",f],{encoding:"utf8"});}
   assert.match(dump,/Class descriptor\s+: 'Lcom\/ejemplo\/fuentes\/ClaseNueva;'/);
   assert.equal(await selector.inputValue(),layout);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log("PASS: APK real de fuentes nuevas no referenciadas, firma v2, DEX y layout verificados; touch="+touch);
 }finally{await browser?.close();if(tmp)await rm(tmp,{recursive:true,force:true});await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
