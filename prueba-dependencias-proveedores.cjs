const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,stat}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const sha=b=>createHash("sha256").update(b).digest("hex");
(async()=>{
 const dist=await realpath(process.argv[2]),touch=!!process.env.APKC_PRUEBA_TACTIL;
 const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname,m=/^\/(legacy|fixture)\/(.*)$/.exec(path);
  if(!m)return res.writeHead(404).end();
  const [,modo,rel]=m,headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
  if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control deps</title>");
  if(modo==="fixture"&&rel==="proveedor-dependencias-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {proveedorDependenciasCopia} from "./proveedor-dependencias-copia-fixture.mjs";');
  let f=resolve(__dirname,rel);if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
  try{if(!(await stat(f)).isFile())throw Error();}catch{f=resolve(dist,rel);if(!f.startsWith(dist+sep))return res.writeHead(404).end();}
  try{const b=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(b);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{}),externas=[],errores=[];
  const root="http://127.0.0.1:"+server.address().port,legacy=root+"/legacy/",fixture=root+"/fixture/";
  await ctx.route("**/*",r=>r.request().url().startsWith(root+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
  const control=await ctx.newPage();await control.goto(fixture+"control.html");
  const setup=await control.evaluate(async()=>{
    const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js");
    const {inventariarDependencias}=await import("./inventario-dependencias-copia.mjs"),enc=s=>new TextEncoder().encode(s);
    const modificar=s=>zipDelArbol([["META-INF/MANIFEST.MF",enc("Manifest-Version: 1.0\r\n\r\n")],["contenido.txt",enc(s)]]);
    const uno=modificar("UNO"),dos=modificar("DOS");if(uno.length!==dos.length)throw Error("JAR mismo tamaño no generado");
    window.uno=uno;window.dos=dos;
    const reg=(await import("./registro-proyectos-v2-fixture.mjs")).abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    window.reg=reg;
    async function crear(nombre,otro,modo){
      const {files}=buildProject({name:nombre,package:"com.ejemplo.deps",template:"hola",minsdk:"21",targetsdk:"34"});delete files[".gitignore"];
      const entradas=Object.entries(files).map(([r,v])=>[r,enc(v)]);
      entradas.push([otro?"jar/otro.jar":"jar/demo.jar",uno],["res/__deps/demo/values/strings.xml",enc("<resources/>")]);
      const propuesta=(await inventariarDependencias(entradas)).propuesta;
      entradas.push(["deps.lock.json",otro?enc("{malformed"):propuesta]);
      const zip=new Blob([zipDelArbol(entradas)]);
      const identidad=modo==="fixture"?await reg.crearDesdeZip(zip,{nombre,api:34}):(await (await import("./proyecto-editable-opfs.mjs")).importarProyectoEditableZip(zip,{nombre,api:34})).identidad;
      return {identidad,propuesta:[...propuesta]};
    }
    return {legacy:[await crear("Legacy A",false,"legacy"),await crear("Legacy B",true,"legacy")],
      fixture:[await crear("V2 A",false,"fixture"),await crear("V2 B",true,"fixture")],uno:[...uno],dos:[...dos]};
  });
  const abrir=async(base,id)=>{const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(base+"dependencias-copia.html#"+id);return p;};
  const estado=p=>p.locator("#estado"),press=async l=>touch?l.tap():l.click();
  const paginas={legacy:[],fixture:[]};
  for(const modo of ["legacy","fixture"]){
    const [a,b]=setup[modo],base=modo==="legacy"?legacy:fixture;
    const pa=await abrir(base,a.identidad.id),pb=await abrir(base,b.identidad.id);paginas[modo]=[pa,pb];
    await estado(pa).filter({hasText:"El lock coincide con los archivos guardados."}).waitFor();
    await estado(pb).filter({hasText:"El lock guardado no coincide o no es válido."}).waitFor();
    assert.match(await pb.locator("#avisos").innerText(),/lock inválido/);
    assert.equal(await pa.locator("#nombre-proyecto").innerText(),a.identidad.nombre);
    assert.equal(await pa.locator("#archivos>li").count(),2);assert.match(await pa.locator("#archivos").innerText(),/jar\/demo.jar/);
    assert.match(await pb.locator("#archivos").innerText(),/jar\/otro.jar/);assert.doesNotMatch(await pb.locator("#archivos").innerText(),/demo.jar/);
    await press(pa.locator("#archivos summary").first());
    assert.match(await pa.locator("#archivos").innerText(),new RegExp(sha(Buffer.from(setup.uno))));
    assert.equal(await pa.locator("#modo-dependencias-lectura").isVisible(),false);
    assert.equal(await pa.locator("#modo-dependencias-versionado").isVisible(),modo==="fixture");
    assert.equal(await pa.locator("#catalogo-dependencias").isVisible(),modo==="legacy");
    assert.equal(await pa.locator("#activacion-local").isVisible(),true);
    assert.equal(await pa.locator("#crear-lock").isDisabled(),true);
    assert.equal(await pa.locator("#revisar-lock").isDisabled(),true);
    assert.equal(await pb.locator("#revisar-lock").isDisabled(),true);
  }
  // The URL hash never selects a provider; each page rejects the UUID of the other.
  for(const [base,id] of [[legacy,setup.fixture[0].identidad.id],[fixture,setup.legacy[0].identidad.id]]){
    const p=await abrir(base,id);await estado(p).filter({hasText:"No se pudo leer el proyecto:"}).waitFor();
    assert.equal(await p.locator("#archivos>li").count(),0);assert.equal(await p.locator("#exportar-lock").isDisabled(),true);await p.close();
  }
  // Truncate/corrupt only synthetic fixture data via each registered owner.
  await ctx.setOffline(true);
  async function editar(modo,id,ruta,datos){
    await control.evaluate(async({modo,id,ruta,datos})=>{
      const b=new Uint8Array(datos);
      if(modo==="fixture"){
        const {host}=await reg.seleccionar(id,2),x=await host.leerDocumento(ruta);
        const op=await host.prepararEdicion({revision:x.revision,documento:x.documento,ruta:x.ruta,blob:x.blob,antes:x.datos,datos:b});
        await host.confirmar(op);
      }else{
        let d=await navigator.storage.getDirectory();for(const n of ["proyectos",id,...ruta.split("/").slice(0,-1)])d=await d.getDirectoryHandle(n);
        const w=await (await d.getFileHandle(ruta.split("/").at(-1))).createWritable();await w.write(b);await w.close();
      }
    },{modo,id,ruta,datos});
  }
  async function leer(modo,id,ruta){
    return control.evaluate(async({modo,id,ruta})=>{
      if(modo==="fixture"){const {host}=await reg.seleccionar(id,2);return [...(await host.leerDocumento(ruta)).datos];}
      let d=await navigator.storage.getDirectory();for(const n of ["proyectos",id,...ruta.split("/").slice(0,-1)])d=await d.getDirectoryHandle(n);
      return [...new Uint8Array(await (await (await d.getFileHandle(ruta.split("/").at(-1))).getFile()).arrayBuffer())];
    },{modo,id,ruta});
  }
  for(const modo of ["legacy","fixture"]){
    const [a,b]=setup[modo],[pa,pb]=paginas[modo],id=a.identidad.id;
    const [d]=await Promise.all([pa.waitForEvent("download"),press(pa.locator("#exportar-lock"))]);
    assert.deepEqual(await readFile(await d.path()),Buffer.from(a.propuesta));
    await editar(modo,id,"jar/demo.jar",setup.dos); // same-size changed jar invalidates proposal
    await press(pa.locator("#exportar-lock"));await estado(pa).filter({hasText:"Los archivos cambiaron."}).waitFor();
    assert.match(await pa.locator("#avisos").innerText(),/Bytes distintos del lock/);
    const [nueva]=await Promise.all([pa.waitForEvent("download"),press(pa.locator("#exportar-lock"))]);
    const propuesta=JSON.parse(await readFile(await nueva.path(),"utf8"));
    assert.equal(propuesta.archivos.find(x=>x.ruta==="jar/demo.jar").sha256,sha(Buffer.from(setup.dos)));
    assert.deepEqual(await leer(modo,id,"deps.lock.json"),a.propuesta); // export never writes
    assert.deepEqual(await leer(modo,b.identidad.id,"jar/otro.jar"),setup.uno);
    await editar(modo,id,"deps.lock.json",[123]);await press(pa.locator("#actualizar"));
    await estado(pa).filter({hasText:"El lock guardado no coincide o no es válido."}).waitFor();
    assert.match(await pa.locator("#avisos").innerText(),/lock inválido/);assert.equal(await pa.locator("#revisar-lock").isDisabled(),true);
    assert.deepEqual(await leer(modo,id,"deps.lock.json"),[123]);
    await press(pb.locator("#actualizar"));await estado(pb).filter({hasText:"El lock guardado no coincide o no es válido."}).waitFor();
    assert.match(await pb.locator("#archivos").innerText(),/jar\/otro.jar/);
    const medidas=await pa.evaluate(()=>({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth}));assert.equal(medidas.scroll,medidas.client);
    console.log(JSON.stringify({modo,touch,resultado:"PASS: página real, lock exacto, UUID distinto, offline refresh/export, JAR mismo tamaño cambiado, lock corrupto, ninguna escritura de inventario"}));
  }
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
