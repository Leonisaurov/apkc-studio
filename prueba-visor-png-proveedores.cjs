const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,stat}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const dist=await realpath(process.argv[2]),touch=!!process.env.APKC_PRUEBA_TACTIL;
 const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname;
  const m=/^\/(legacy|fixture)\/(.*)$/.exec(path);
  if(!m)return res.writeHead(404).end();
  const [,modo,rel]=m,headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
  if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control PNG</title>");
  if(modo==="fixture"&&rel==="proveedor-editor-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {abrirProveedorEditorFixture as abrirProveedorEditorCopia} from "./proveedor-editor-copia-fixture.mjs";');
  let f=resolve(__dirname,rel);
  if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
  try{if(!(await stat(f)).isFile())throw Error();}catch{f=resolve(dist,rel);if(!f.startsWith(dist+sep))return res.writeHead(404).end();}
  try{const b=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(b);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  for(const modo of ["legacy","fixture"]){
   const ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port+"/"+modo+"/",externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   const control=await ctx.newPage();await control.goto(url+"control.html");
   const setup=await control.evaluate(async modo=>{
    const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s),r="res/drawable/ejemplo.png";
    let reg=null;
    if(modo==="fixture")reg=(await import("./registro-proyectos-v2-fixture.mjs")).abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    window.reg=reg;
    async function png(w,h,color){
      const c=document.createElement("canvas");c.width=w;c.height=h;const x=c.getContext("2d");x.fillStyle=color;x.fillRect(0,0,w,h);
      return new Uint8Array(await (await new Promise(resolve=>c.toBlob(resolve,"image/png"))).arrayBuffer());
    }
    const verde=await png(2,3,"#00ff00"),azul=await png(3,2,"#0000ff");window.verde=verde;window.azul=azul;
    async function crear(nombre,imagen){
      const {files}=buildProject({name:nombre,package:"com.ejemplo.png",template:"hola",minsdk:"21",targetsdk:"34"});delete files[".gitignore"];
      const gigante=imagen.slice();gigante[16]=1;
      const entradas=Object.entries(files).map(([r,v])=>[r,enc(v)]);
      entradas.push(["res/raw/texto.txt",enc("texto\ninicial\n")],[r,imagen],["res/drawable/falsa.png",enc("<svg/>")],["res/drawable/gigante.png",gigante]);
      const zip=new Blob([zipDelArbol(entradas)]);
      return reg?reg.crearDesdeZip(zip,{nombre,api:34}):(await (await import("./proyecto-editable-opfs.mjs")).importarProyectoEditableZip(zip,{nombre,api:34})).identidad;
    }
    return {a:await crear("PNG A",verde),b:await crear("PNG B",azul),verde:[...verde],azul:[...azul]};
   },modo);
   const abrir=async id=>{const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"editor-copia.html#"+id);await p.locator("#texto").waitFor({state:"visible"});return p;};
   const a=await abrir(setup.a.id),b=await abrir(setup.b.id);
   const press=async loc=>touch?loc.tap():loc.click(),selector=p=>p.locator("#archivos"),texto=p=>p.locator("#texto"),dlg=p=>p.getByRole("dialog",{name:"Vista previa de PNG"});
   const canvas=p=>p.locator("#imagen-png"),color=p=>canvas(p).evaluate(c=>[...c.getContext("2d").getImageData(0,0,1,1).data]);
   const ver=async(p,r="res/drawable/ejemplo.png")=>{await selector(p).selectOption(r);await dlg(p).waitFor({state:"visible"});};
   const volver=p=>dlg(p).getByRole("button",{name:"Volver al archivo"});
   await selector(a).selectOption("res/raw/texto.txt");
   await a.waitForFunction(()=>document.querySelector("#texto").value==="texto\ninicial\n");
   await texto(a).fill("borrador que se conserva\n");
   await texto(a).evaluate(t=>{t.focus();t.setSelectionRange(2,7);});
   assert.deepEqual(await texto(a).evaluate(t=>[t.selectionStart,t.selectionEnd]),[2,7]);
   await texto(a).press("Control+p");const buscar=a.getByRole("dialog",{name:"Abrir archivo rápido"}).getByRole("searchbox");
   await buscar.fill("ejemplo.png");await buscar.press("Enter");await dlg(a).getByText("2 × 3 px · Solo lectura",{exact:true}).waitFor();
   assert.deepEqual(await color(a),[0,255,0,255]);
   await ver(b);await dlg(b).getByText("3 × 2 px · Solo lectura",{exact:true}).waitFor();
   assert.deepEqual(await color(b),[0,0,255,255]);
   // Change only A through its own provider while its viewer is open.
   await control.evaluate(async({id,modo})=>{
    const r="res/drawable/ejemplo.png";
    if(modo==="fixture"){
      const {host}=await reg.seleccionar(id,2),x=await host.leerDocumento(r);
      const op=await host.prepararEdicion({revision:x.revision,ruta:r,documento:x.documento,blob:x.blob,antes:x.datos,datos:azul});await host.confirmar(op);
    }else{
      let d=await navigator.storage.getDirectory();
      for(const p of ["proyectos",id,"res","drawable"])d=await d.getDirectoryHandle(p);
      const w=await (await d.getFileHandle("ejemplo.png")).createWritable();await w.write(azul);await w.close();
    }
   },{id:setup.a.id,modo});
   const [d]=await Promise.all([a.waitForEvent("download"),press(dlg(a).getByRole("button",{name:"Descargar PNG guardado"}))]);
   assert.equal(d.suggestedFilename(),"ejemplo.png");assert.deepEqual(await readFile(await d.path()),Buffer.from(setup.verde));
   assert.deepEqual(await texto(a).evaluate(t=>[t.selectionStart,t.selectionEnd]),[2,7]);
   await press(volver(a));await dlg(a).waitFor({state:"hidden"});
   await a.waitForFunction(()=>document.querySelector("#texto").selectionStart===2&&document.querySelector("#texto").selectionEnd===7);
   assert.equal(await texto(a).inputValue(),"borrador que se conserva\n");assert.deepEqual(await texto(a).evaluate(t=>[t.selectionStart,t.selectionEnd]),[2,7]);
   assert.equal(await a.locator('[role=tab][aria-label="res/drawable/ejemplo.png"]').count(),0);
   await texto(a).evaluate(t=>{t.focus();t.setSelectionRange(3,8,"backward");});
   await texto(a).press("Control+p");await buscar.fill("ejemplo.png");await buscar.press("Enter");
   await dlg(a).getByText("3 × 2 px · Solo lectura",{exact:true}).waitFor();assert.deepEqual(await color(a),[0,0,255,255]);
   await volver(a).press("Escape");await dlg(a).waitFor({state:"hidden"});
   await a.waitForFunction(()=>document.querySelector("#texto").selectionStart===3&&document.querySelector("#texto").selectionEnd===8);
   assert.equal(await texto(a).evaluate(t=>t.selectionDirection),"backward");
   for(const [r,m] of [["falsa","Este archivo no es un PNG válido."],["gigante","Las dimensiones del PNG superan el límite de la vista previa."]]){
    await ver(a,"res/drawable/"+r+".png");await dlg(a).getByText(m,{exact:true}).waitFor();
    assert.equal(await canvas(a).isVisible(),false);assert.equal(await dlg(a).getByRole("button",{name:"Descargar PNG guardado"}).isDisabled(),true);
    await press(volver(a));
   }
   assert.equal(await texto(a).inputValue(),"borrador que se conserva\n");assert.equal(await selector(a).inputValue(),"res/raw/texto.txt");
   await press(volver(b));assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({modo,touch,result:"PASS: editor real, PNG binario aislado, píxeles, descarga de captura tras cambio, reapertura nueva, rechazo SVG/dimensiones, borrador/selección intactos"}));
   await ctx.close();
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
