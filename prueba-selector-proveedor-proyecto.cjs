const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
  const server=createServer(async(req,res)=>{
    const ruta=new URL(req.url,"http://localhost").pathname;
    if(ruta==="/")return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>Selector prueba</title>");
    const local=resolve(__dirname,"."+ruta);
    if(!local.startsWith(__dirname+sep))return res.writeHead(404).end();
    try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(local));}
    catch{res.writeHead(404).end();}
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
    const url="http://127.0.0.1:"+server.address().port+"/";
    await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
    const abrir=async()=>{const p=await ctx.newPage();await p.goto(url);return p;};
    const a=await abrir(),b=await abrir();
    const identidad=await a.evaluate(async()=>{
      const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
      return (await crearProyectoEditablePlantilla({nombre:"Legacy fixture",paquete:"com.ejemplo.legacy",plantilla:"hola",api:34})).identidad;
    });
    const claim=(p,id)=>p.evaluate(async id=>(await import("./proyecto-editable-opfs.mjs")).leerReclamoProveedorLegacy(id),id);
    const esperado={identidad,proveedor:"opfs",versionLector:1,estado:"listo"};
    assert.deepEqual(await claim(b,identidad.id),esperado);
    const resultado=await b.evaluate(async id=>{
      const {leerReclamoProveedorLegacy,leerContextoProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const {crearSelectorProveedorProyecto}=await import("./selector-proveedor-proyecto.mjs");
      const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs");
      const r=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
      const seleccionar=crearSelectorProveedorProyecto({leerLegacy:leerReclamoProveedorLegacy,leerVersionado:r.consultar,
        abrirLegacy:async x=>({proveedor:"opfs",identidad:(await leerContextoProyectoEditable(x.identidad.id)).identidad}),
        abrirVersionado:x=>r.seleccionar(x.identidad.id,x.versionLector)});
      return seleccionar(id);
    },identidad.id);
    assert.deepEqual(resultado,{identidad,proveedor:"opfs"});
    await a.evaluate(async id=>{
      const {cambiarPapeleraProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      await cambiarPapeleraProyectoEditable(id,{mover:true,revision:0,nombre:"Legacy fixture"});
    },identidad.id);
    assert.deepEqual(await claim(b,identidad.id),{...esperado,estado:"bloqueado"});
    assert.equal(await claim(b,"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),null);
    // A genuine registry claim survives absence of file root. The test
    // removes only its own synthetic UUID folder, never a real project.
    await a.evaluate(async id=>{
      const {cambiarPapeleraProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      await cambiarPapeleraProyectoEditable(id,{mover:false,revision:1,nombre:"Legacy fixture"});
      const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("proyectos");
      await d.removeEntry(id,{recursive:true});
    },identidad.id);
    assert.deepEqual(await claim(b,identidad.id),esperado);
    assert.equal(await b.evaluate(async id=>(await import("./proyecto-editable-opfs.mjs")).leerContextoProyectoEditable(id),identidad.id),null);
    // Generic persistence in isolated namespace, real cross-window strict CAS.
    for(const p of [a,b])await p.evaluate(async()=>{
      const {abrirRegistroProveedor}=await import("./registro-proveedor-proyecto.mjs");
      window.reg=abrirRegistroProveedor({espacio:"selector-prueba-cas",certificar:()=>true,
        normalizar:(x,id)=>{if(!x||x.identidad.id!==id||!["pendiente","listo"].includes(x.estado))throw Error("Registro inválido");return x;}});
    });
    const inicial={identidad,estado:"pendiente"},final={identidad,estado:"listo"};
    await a.evaluate(r=>reg.agregar(r,1),inicial);assert.deepEqual(await b.evaluate(id=>reg.leer(id),identidad.id),inicial);
    await a.evaluate(({inicial,final})=>reg.cambiar(inicial,final),{inicial,final});
    await assert.rejects(b.evaluate(({inicial,final})=>reg.cambiar(inicial,final),{inicial,final}),/CAS/);
    await assert.rejects(b.evaluate(r=>reg.agregar(r,1),final),/Cota/);
    assert.deepEqual(await b.evaluate(()=>reg.listar()),[final]);
    await a.close();await b.close();const c=await abrir();assert.deepEqual(await claim(c,identidad.id),esperado);
    console.log(JSON.stringify({touch,resultado:"PASS: claim real legacy, papelera, raíz ausente, selector mixto consulta ambos registros, CAS real 2 ventanas"}));
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
