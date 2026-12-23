// Contrato de la superficie fuente: HTML y CSS del editor y módulo del árbol
// reales, sin cargar el proveedor ni el empaquetado de compilación.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve}=require("node:path");
const {chromium}=require("playwright");

(async()=>{
 const root=resolve(process.argv[2]||__dirname);
 const html=(await readFile(resolve(root,"editor-copia.html"),"utf8"))
   .replace('<script type="module" src="./editor-copia.mjs"></script>',"");
 const server=createServer(async(req,res)=>{
   const path=new URL(req.url,"http://localhost").pathname;
   if(path==="/")return res.writeHead(200,{"Content-Type":"text/html"}).end(html);
   if(path!=="/consulta-copia.css"&&path!=="/arbol-archivos-copia.mjs")return res.writeHead(404).end();
   res.writeHead(200,{"Content-Type":path.endsWith(".css")?"text/css":"text/javascript"}).end(await readFile(resolve(root,path.slice(1))));
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const casos=process.env.APKC_PRUEBA_TACTIL?[{width:320,height:640,touch:true,size:32}]:[
    {width:1440,height:900,touch:false,size:16},{width:320,height:640,touch:true,size:16},
    {width:320,height:640,touch:true,size:32}];
  for(const cfg of casos){
   const ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height},isMobile:cfg.touch,hasTouch:cfg.touch});
   try{
    const p=await ctx.newPage(),errors=[],externas=[],url="http://127.0.0.1:"+server.address().port+"/";
    p.on("pageerror",e=>errors.push(e.message));
    await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
    await p.goto(url);
    const fixture=await p.evaluate(async cfg=>{
      const {montarArbolArchivos}=await import("./arbol-archivos-copia.mjs");
      document.documentElement.style.fontSize=cfg.size+"px";
      if(cfg.size===32)document.documentElement.style.letterSpacing=".12em";
      document.getElementById("vista").hidden=false;
      const panel=document.getElementById("explorador-archivos"),lista=document.getElementById("arbol-archivos");
      panel.open=true;
      // Todos los segmentos son válidos y la ruta está por debajo de 768
      // caracteres. Varias carpetas largas y 16 niveles son legítimos.
      const segmentos=["directorioExtenso".repeat(3),...Array.from({length:15},(_,i)=>"nivel"+(i+1))],
        rama=segmentos.join("/"),activo=rama+"/A.txt",destino=rama+"/B.txt";
      const files=[activo,destino].map(rel=>({rel,ruta:"/fixture/"+rel}));
      window.aperturas=[];
      const arbol=montarArbolArchivos(lista,files,r=>window.aperturas.push(r));
      arbol.actualizar("/fixture/"+activo,[],false);
      return {destino,segmentos};
    },cfg);
    const nav=p.locator("#explorador-archivos nav"),row=p.locator("#arbol-archivos").locator('button[title="'+fixture.destino+'"]');
    await row.waitFor({state:"visible"});
    const sizes=await nav.evaluate(n=>{
      const rect=n.getBoundingClientRect(),controles=[...n.querySelectorAll("summary,button")],limite=rect.left+n.clientWidth;
      return {scrollWidth:n.scrollWidth,clientWidth:n.clientWidth,controls:controles.map(e=>{
        const b=e.getBoundingClientRect();return {nombre:e.textContent,width:b.width,height:b.height,izq:b.left-rect.left,der:b.right-limite};
      })};
    });
    console.log("ARBOL",JSON.stringify({cfg,scroll:[sizes.scrollWidth,sizes.clientWidth],maxExceso:Math.max(...sizes.controls.map(c=>c.der)),minAncho:Math.min(...sizes.controls.map(c=>c.width))}));
    assert.ok(sizes.scrollWidth<=sizes.clientWidth+1,"El árbol necesita desplazamiento horizontal: "+JSON.stringify(sizes));
    assert.ok(sizes.controls.every(c=>c.izq>=-1&&c.der<=1&&c.width>=44&&c.height>=44),"Control fuera del espacio visible");
    const primero=nav.locator("summary").first();await primero.focus();
    // Navegación real por teclado hasta el segundo archivo a cualquier
    // anchura, con el anillo de foco y la fila visibles sin scroll lateral.
    for(let i=0;i<fixture.segmentos.length+1;i++)await p.keyboard.press("Tab");
    assert.equal(await row.evaluate(e=>e===document.activeElement),true);
    assert.equal(await row.evaluate(e=>e.matches(":focus-visible")),true);
    if(cfg.touch)await row.tap();else await p.keyboard.press("Enter");
    assert.deepEqual(await p.evaluate(()=>window.aperturas),["/fixture/"+fixture.destino]);
    assert.equal(await nav.evaluate(e=>e.scrollLeft),0);
    assert.deepEqual(errors,[]);assert.deepEqual(externas,[]);
   }finally{await ctx.close();}
  }
  console.log("PASS árbol del editor fuente: rutas profundas, ancho 320, texto 200 %, separación letras y foco teclado/táctil");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
