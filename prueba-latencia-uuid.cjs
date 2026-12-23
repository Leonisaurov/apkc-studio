// Local, synthetic 20-layout UUID; real touch events and browser-side timing.
const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile}=require("node:fs/promises"),{resolve,sep,extname}=require("node:path"),{chromium}=require("playwright");
const root=resolve(process.argv[2]||__dirname),mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json"};
(async()=>{
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control latencia</title>");
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:["--disable-background-networking"]});
  const ctx=await browser.newContext({viewport:{width:360,height:640},isMobile:true,hasTouch:true}),errores=[],externas=[];
  const url="http://127.0.0.1:"+server.address().port+"/";
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"control.html");
  const ns="http://schemas.android.com/apk/res/android",manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.latencia"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
  const rutas=Array.from({length:20},(_,i)=>"res/layout/pantalla_"+String(i).padStart(2,"0")+"_latencia.xml");
  const layout=i=>'<LinearLayout xmlns:android="'+ns+'" android:id="@+id/raiz" android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical"><TextView android:id="@+id/etiqueta" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Pantalla '+i+'"/><ImageView android:id="@+id/imagen" android:layout_width="80dp" android:layout_height="60dp" android:src="@android:drawable/ic_delete"/></LinearLayout>';
  const layouts=rutas.map((r,i)=>[r,layout(i)]);
  const id=await p.evaluate(async({manifest,layouts})=>{
    const {zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
    const enc=s=>new TextEncoder().encode(s);
    return (await importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],...layouts.map(([r,x])=>[r,enc(x)]),["res/values/dimens.xml",enc('<resources><dimen name="medida_con_nombre_largo_de_prueba">32dp</dimen></resources>')]])]),{nombre:"Prueba latencia 20",api:34})).identidad.id;
  },{manifest,layouts});
  const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
  const field=e.locator("#texto"),sel=e.locator("#archivos"),tabs=e.locator("#pestanas-archivos"),dlg=e.getByRole("dialog",{name:"Diseño de layouts"}),panel=e.locator("#panel-inspector-copia");
  await e.waitForFunction(()=>!document.querySelector("#archivos").disabled);
  for(let i=0;i<20;i++){
    await sel.selectOption(rutas[i]);await e.waitForFunction(({r,x})=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===r&&document.querySelector("#texto").value===x,{r:rutas[i],x:layout(i)});
  }
  const manifestTab=tabs.getByRole("tab",{name:"AndroidManifest.xml",exact:true});
  if(await manifestTab.count()){
    await manifestTab.tap();await e.waitForFunction(()=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value==="AndroidManifest.xml");
    await e.locator("#cerrar-archivo").tap();await manifestTab.waitFor({state:"detached"});
  }
  assert.equal(await tabs.getByRole("tab").count(),20);
  console.log("WARM 20 tabs");
  await e.evaluate(()=>{
    const muestra={actual:null,registros:[],longTasks:[],draws:0};
    window.__a8=muestra;
    const ctx=CanvasRenderingContext2D.prototype,original=ctx.drawImage;
    ctx.drawImage=function(...args){if(this.canvas.id==="lienzo-diseno-copia")muestra.draws++;return original.apply(this,args);};
    const observar=new MutationObserver(ms=>{
      if(!muestra.actual)return;
      for(const m of ms){
        const id=m.target.id,where=m.target.closest?.("#pestanas-archivos")?"tabs":m.target.closest?.("#jerarquia-copia")?"hierarchy":m.target.closest?.("#atributos-copia")?"attributes":id==="lienzo-diseno-copia"?"canvas":m.target.closest?.("#panel-inspector-copia")?"inspector:"+(id??m.target.tagName):"other";
        const k=where+":"+(m.attributeName??m.type);
        muestra.actual.mut[k]=(muestra.actual.mut[k]??0)+1;
        // Hidden inspector is unchanged during ordinary tab transitions; count
        // equal attribute assignments and replacement of identical text.
        const igual=m.type==="attributes"?m.oldValue===m.target.getAttribute(m.attributeName)
          : m.type==="childList"&&m.removedNodes.length&&m.addedNodes.length&&
            Array.from(m.removedNodes,n=>n.textContent).join("")===Array.from(m.addedNodes,n=>n.textContent).join("");
        if(igual&&where.startsWith("inspector:"))muestra.actual.redundantes[k]=(muestra.actual.redundantes[k]??0)+1;
      }
    });
    for(const id of ["pestanas-archivos","panel-inspector-copia","lienzo-diseno-copia"])observar.observe(document.getElementById(id),{attributes:true,attributeOldValue:true,childList:true,subtree:true});
    if(PerformanceObserver.supportedEntryTypes.includes("longtask"))new PerformanceObserver(list=>muestra.longTasks.push(...list.getEntries().map(x=>({start:x.startTime,duration:x.duration})))).observe({entryTypes:["longtask"]});
    document.addEventListener("click",ev=>{
      const a=muestra.actual;if(!a||a.start!==null)return;
      const tipo=a.tipo;
      if(tipo==="switch" && ev.target.closest('[role="tab"]')?.getAttribute("aria-label")!==a.ruta)return;
      if(tipo==="design" && !ev.target.closest("#abrir-diseno-copia"))return;
      if(tipo==="inspector" && !ev.target.closest("#panel-inspector-copia summary"))return;
      a.start=performance.now();a.draw0=muestra.draws;
      const q=s=>document.querySelector(s);
      const listo=()=>tipo==="switch"
        ? q("#archivos").value===a.ruta&&!q("#archivos").disabled&&q("#texto").value===a.xml&&q('#pestanas-archivos [aria-selected="true"]')?.getAttribute("aria-label")===a.ruta
        : tipo==="design"?q("#diseno-copia").open&&!q("#lienzo-diseno-copia").hidden&&q("#lienzo-diseno-copia").width>0&&q("#jerarquia-copia").children.length===3
        : q("#panel-inspector-copia").open&&q("#jerarquia-copia").children.length===3;
      const revisar=()=>{if(muestra.actual!==a)return;if(!listo()){requestAnimationFrame(revisar);return;}a.ready=performance.now()-a.start;a.drawReady=muestra.draws-a.draw0;};
      requestAnimationFrame(revisar);
    },true);
  });
  async function medir(tipo,ruta,xml,q){
    await e.evaluate(({tipo,ruta,xml})=>{window.__a8.actual={tipo,ruta,xml,start:null,ready:null,mut:{},redundantes:{}};},{tipo,ruta,xml});
    await q.tap();
    await e.waitForFunction(()=>window.__a8.actual.ready!==null);
    await e.waitForTimeout(150);
    const r=await e.evaluate(()=>{const s=window.__a8,a=s.actual;s.actual=null;return {tipo:a.tipo,ruta:a.ruta,ready:Math.round(a.ready*10)/10,draws:a.drawReady,totalDraws:s.draws-a.draw0,mut:a.mut,redundantes:a.redundantes,long:s.longTasks.filter(t=>t.start<=a.start+a.ready+150&&t.start+t.duration>=a.start).map(t=>Math.round(t.duration))};});
    assert.equal(await field.inputValue(),xml);
    console.log(JSON.stringify(r));return r;
  }
  const resultados=[];
  const orden=[...Array.from({length:10},(_,i)=>[i,19-i]).flat()];
  for(let ronda=0;ronda<2;ronda++)for(const i of (ronda?[...orden].reverse():orden)){
    const path=rutas[i],xml=layout(i);
    if(await sel.inputValue()!==path)resultados.push(await medir("switch",path,xml,tabs.getByRole("tab",{name:path,exact:true})));
    if([0,5,10,15].includes(i)){
      resultados.push(await medir("design",path,xml,e.locator("#abrir-diseno-copia")));
      resultados.push(await medir("inspector",path,xml,panel.locator("summary")));
      await dlg.getByRole("button",{name:"Volver al código",exact:true}).tap();await dlg.waitFor({state:"hidden"});
    }
  }
  const estadistica=tipo=>{const a=resultados.filter(x=>x.tipo===tipo),t=a.map(x=>x.ready).sort((x,y)=>x-y),cuenta={},redundantes={};for(const x of a){for(const [k,v] of Object.entries(x.mut))cuenta[k]=(cuenta[k]??0)+v;for(const [k,v] of Object.entries(x.redundantes))redundantes[k]=(redundantes[k]??0)+v;}return {n:t.length,mediana:t[Math.floor(t.length/2)],p90:t[Math.ceil(t.length*.9)-1],max:t.at(-1),draws:a.reduce((n,x)=>n+x.totalDraws,0),mut:cuenta,redundantes,longtasks:a.flatMap(x=>x.long)};};
  assert.equal(await tabs.getByRole("tab").count(),20);
  assert.equal(await e.locator("#guardar").isDisabled(),true);assert.equal(await e.locator("#deshacer").isDisabled(),true);
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  const resumen=Object.fromEntries(["switch","design","inspector"].map(t=>[t,estadistica(t)]));
  console.log("SUMMARY "+JSON.stringify(resumen));
  // Structural gate, not a latency threshold on a shared/variable CPU.
  assert.equal(resumen.switch.n,38);
  assert.equal(resumen.design.n,8);
  assert.equal(resumen.inspector.n,8);
  assert.deepEqual(resumen.switch.redundantes,{},"closed inspector must not rewrite unchanged attributes/text while switching hot tabs");
  assert.equal(resumen.switch.draws,0);assert.equal(resumen.design.draws,8);assert.equal(resumen.inspector.draws,0);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
