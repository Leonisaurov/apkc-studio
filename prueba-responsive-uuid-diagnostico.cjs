// Product UUID editor: real imported layout, internal tab scroll and responsive interactions.
const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile,mkdir}=require("node:fs/promises"),{resolve,sep,extname}=require("node:path"),{chromium}=require("playwright");
const root=resolve(process.argv[2]||__dirname),mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json"};
const profiles=[[1366,900,false],[360,640,true],[390,720,true],[768,1024,true]];
(async()=>{
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control responsive</title>");
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser,fail=[];
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:["--disable-background-networking"]});
  const url="http://127.0.0.1:"+server.address().port+"/";
  for(const [width,height,touch] of profiles.filter(([w])=>!process.env.APKC_WIDTH||Number(process.env.APKC_WIDTH)===w)){
   const ctx=await browser.newContext({viewport:{width,height},isMobile:touch,hasTouch:touch}),errores=[],externas=[];
   try{
    await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
    const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"control.html");
    const ns="http://schemas.android.com/apk/res/android",manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.responsive"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
    const long=["principal","detalle","catalogo","historial","configuracion"].map(n=>"res/layout/pantalla_"+n+"_nombre_largo_para_una_pestana.xml");
    const layout='<LinearLayout xmlns:android="'+ns+'" android:id="@+id/raiz" android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical"><TextView android:id="@+id/etiqueta" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Auditoría responsive"/></LinearLayout>';
    const id=await p.evaluate(async({long,manifest,layout})=>{
      const {zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
      const enc=s=>new TextEncoder().encode(s);
      return (await importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],...long.map(r=>[r,enc(layout)])])]),{nombre:"Proyecto responsive",api:34})).identidad.id;
    },{long,manifest,layout});
    await ctx.addInitScript(()=>{
      window.__tabtrace=[];
      function snap(t=document.querySelector("#pestanas-archivos")){
        const b=t?.querySelector('[aria-selected="true"]');if(!b)return null;
        const r=b.getBoundingClientRect(),p=t.getBoundingClientRect();
        return {time:performance.now(),inner:innerWidth,outer:outerWidth,dpr:devicePixelRatio,
          visual:window.visualViewport&&{width:visualViewport.width,height:visualViewport.height,scale:visualViewport.scale},
          cl:t.clientWidth,sw:t.scrollWidth,sl:t.scrollLeft,l:r.left-p.left,r:r.right-p.left,pw:p.width,bw:r.width,
          focus:document.activeElement?.id,selected:b.getAttribute("aria-label"),font:getComputedStyle(b).font};
      }
      function record(event){window.__tabtrace.push({event,snap:snap()});if(window.__tabtrace.length>100)window.__tabtrace.shift();}
      const R=window.ResizeObserver;
      window.ResizeObserver=class extends R{constructor(cb){super((entries,obs)=>{
        const t=document.querySelector("#pestanas-archivos"),tipo=entries.some(e=>e.target===t);
        if(tipo)record("observer-before");cb(entries,obs);if(tipo)record("observer-after");
      });}};
      addEventListener("resize",()=>record("window-resize"));
      addEventListener("scroll",e=>{if(e.target?.id==="pestanas-archivos")record("strip-scroll");},true);
      window.__tabsnap=()=>snap();
    });
    const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));e.on("dialog",d=>d.accept());await e.goto(url+"editor-copia.html#"+id);
    const field=e.locator("#texto"),sel=e.locator("#archivos"),tabs=e.locator("#pestanas-archivos"),run=e.locator("#ejecutar-copia");
    const press=q=>touch?q.tap():q.click();
    await e.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    async function elegir(path){await sel.selectOption(path);await e.waitForFunction(path=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===path&&document.querySelector('#pestanas-archivos [aria-selected="true"]')?.getAttribute("aria-label")===path,path);}
    async function medir(etapa){
      const medida=await e.evaluate(()=>({inner:innerWidth,doc:document.documentElement.scrollWidth,x:scrollX,abierto:!!document.querySelector("dialog[open]"),dialogo:[...document.querySelectorAll("dialog[open]")].map(d=>({ancho:d.clientWidth,scroll:d.scrollWidth}))}));
      assert.equal(medida.inner,width,etapa);assert.ok(medida.doc<=width&&medida.x===0,etapa+" desborde "+JSON.stringify(medida));for(const d of medida.dialogo)assert.ok(d.scroll<=d.ancho+1,etapa+" dialog overflow "+JSON.stringify(d));
      return medida;
    }
    async function visibleControl(q){
      await q.scrollIntoViewIfNeeded();
      const m=await q.evaluate(el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,t=document.elementFromPoint(x,y);return {x,r:r.right,w:innerWidth,h:r.height,impacto:el===t||el.contains(t)};});
      assert.ok(m.x>=0&&m.r<=m.w+1&&m.h>=44&&m.impacto,JSON.stringify(m));return m;
    }
    async function pestañaVisible(){
      return tabs.evaluate(t=>{const b=t.querySelector('[aria-selected="true"]'),r=b.getBoundingClientRect(),p=t.getBoundingClientRect();return {actual:b.getAttribute("aria-label"),scroll:t.scrollLeft,total:t.scrollWidth,ancho:t.clientWidth,izquierda:r.left-p.left,derecha:r.right-p.left,visible:r.left>=p.left-1&&r.right<=p.right+1};});
    }
    const capturar=async(n)=>{if(process.env.SCREENSHOTS_DIR){await mkdir(process.env.SCREENSHOTS_DIR,{recursive:true});await e.screenshot({path:resolve(process.env.SCREENSHOTS_DIR,width+"-"+n+".png")});}};
    await visibleControl(run);await medir("Run");
    for(const path of long)await elegir(path);
    async function medirControl(id,etapa){
      const q=e.locator("#"+id);
      await q.scrollIntoViewIfNeeded();
      const m=await q.evaluate(el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,t=document.elementFromPoint(x,y);return {ancho:r.width,alto:r.height,impacto:el===t||el.contains(t),nombre:el.getAttribute("aria-label")??el.textContent.trim()};});
      if(m.ancho<44||m.alto<44||!m.impacto)fail.push(width+" "+etapa+" "+id+" "+JSON.stringify(m));
      return [id,m];
    }
    const controles=["inicio-en-editor","inicio-en-otra-pestana","dependencias-en-editor","dependencias-proyecto-copia","ejecutar-copia","nuevo-archivo-copia","abrir-archivo-rapido","solo-codigo-copia","abrir-diseno-copia","cerrar-archivo","dividir-documentos","guardar"];
    const medidas={};for(const id of controles){const [k,m]=await medirControl(id,"barra");medidas[k]=m;}
    console.log(JSON.stringify({width,height,touch,etapa:"objetivos táctiles de la barra",medidas}));
    assert.equal(medidas["inicio-en-otra-pestana"].nombre,"Inicio de APKC Studio en otra pestaña");
    assert.equal(medidas["dependencias-proyecto-copia"].nombre,"Dependencias del proyecto (nueva pestaña)");
    const dividir=e.locator("#dividir-documentos"),secundario=e.locator("#documento-secundario");
    // Measure and exercise all three existing states (open/cancel/join).
    await press(dividir);await secundario.waitFor({state:"visible"});
    assert.equal(await secundario.evaluate(x=>x===document.activeElement),true);
    assert.equal(await dividir.textContent(),"Cancelar división");
    const [,cancelar]=await medirControl("dividir-documentos","cancelar");
    await press(dividir);await secundario.waitFor({state:"hidden"});
    assert.equal(await dividir.textContent(),"Dividir editor");
    await press(dividir);await secundario.selectOption({label:long[0]});
    const panel2=e.locator("#codigo-secundario"),inactivo=e.locator("#texto-inactivo");
    await panel2.waitFor({state:"visible"});assert.equal(await inactivo.inputValue(),layout);
    assert.equal(await field.inputValue(),layout);
    const [,unir]=await medirControl("dividir-documentos","unir");
    const disposicion=await e.evaluate(()=>{const a=document.querySelector("#codigo-principal").getBoundingClientRect(),b=document.querySelector("#codigo-secundario").getBoundingClientRect();return {primario:[a.left,a.top,a.width,a.height],secundario:[b.left,b.top,b.width,b.height]};});
    if(width<=730)assert.ok(disposicion.secundario[1]>=disposicion.primario[1]+disposicion.primario[3]);
    else assert.ok(disposicion.secundario[0]>=disposicion.primario[0]+disposicion.primario[2]);
    await medir("dos documentos");await capturar("split-controls");
    await press(inactivo);await e.waitForFunction(()=>document.querySelector("#codigo-secundario #texto")===document.activeElement);
    assert.equal(await field.inputValue(),layout);
    await press(dividir);await panel2.waitFor({state:"hidden"});assert.equal(await dividir.textContent(),"Dividir editor");
    console.log(JSON.stringify({width,etapa:"dos documentos",cancelar,unir,disposicion}));
    await elegir(long.at(-1));
    const antes=await pestañaVisible();console.log(JSON.stringify({width,height,touch,etapa:"pestaña activa",...antes}));
    if(!antes.visible)fail.push(width+" pestaña activa fuera de su barra");
    await tabs.scrollIntoViewIfNeeded();await capturar("tabs");await medir("pestañas");
    // Manual horizontal tab scrolling is legitimate. Focusing a tab via keyboard
    // can scroll the strip; later input elsewhere must leave viewport position intact.
    const primera=tabs.getByRole("tab",{name:long[0],exact:true});
    await tabs.evaluate(t=>{t.scrollLeft=0;});
    await primera.focus();await field.focus();
    assert.equal(await tabs.evaluate(t=>t.scrollLeft),0,"manual strip scroll survives focus-driven repaints");
    assert.equal((await pestañaVisible()).visible,false);
    await elegir(long[0]);await elegir(long.at(-1));
    assert.equal((await pestañaVisible()).visible,true,"new active document is revealed");
    // A width change must reveal the active tab without focusing it.
    const diagnostico=async etapa=>console.log("TAB_DIAGNOSTIC",JSON.stringify({etapa,...await e.evaluate(()=>({actual:__tabsnap(),trace:__tabtrace}))}));
    await diagnostico("antes");
    try {
    await e.setViewportSize({width:width+90,height});
    await e.waitForFunction(()=>{const t=document.querySelector("#pestanas-archivos"),b=t.querySelector('[aria-selected="true"]'),r=b.getBoundingClientRect(),p=t.getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1;});
    await diagnostico("ampliado");
    await e.setViewportSize({width,height});
    await e.waitForFunction(()=>{const t=document.querySelector("#pestanas-archivos"),b=t.querySelector('[aria-selected="true"]'),r=b.getBoundingClientRect(),p=t.getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1;});
    }finally{await diagnostico("después de reducir o fallo");}
    await primera.focus();await e.keyboard.press("End");
    assert.equal(await tabs.getByRole("tab",{name:long.at(-1),exact:true}).evaluate(x=>x===document.activeElement),true);
    await e.keyboard.press("Enter");await medir("navegación teclado");
    const arbol=e.locator("#explorador-archivos");if(!await arbol.evaluate(x=>x.open))await press(arbol.locator("summary").first());
    const nodo=arbol.getByRole("button",{name:long.at(-1).split("/").at(-1),exact:true});await visibleControl(nodo);await medir("árbol");
    const rapido=e.locator("#abrir-archivo-rapido");await press(rapido);const buscar=e.locator("#buscar-archivo");await buscar.waitFor();assert.equal(await buscar.evaluate(x=>x===document.activeElement),true);await medir("abrir rápido");await e.keyboard.press("Escape");assert.equal(await rapido.evaluate(x=>x===document.activeElement),true);
    await elegir(long.at(-1));const div=e.locator("#abrir-dividida-copia");
    if(width>=900){await press(div);await e.locator("#diseno-en-linea").waitFor({state:"visible"});await medir("dividida");await press(e.locator("#solo-codigo-copia"));}
    else assert.equal(await div.isVisible(),false);
    await press(e.locator("#abrir-diseno-copia"));const dlg=e.getByRole("dialog",{name:"Diseño de layouts"}),canvas=e.locator("#lienzo-diseno-copia");await canvas.waitFor({state:"visible"});
    await medir("diseño");const insp=e.locator("#panel-inspector-copia");if(!await insp.evaluate(x=>x.open))await press(insp.locator("summary"));await medir("inspector");await capturar("design");const volver=dlg.getByRole("button",{name:"Volver al código"});await visibleControl(volver);await press(volver);await dlg.waitFor({state:"hidden"});
    const borrador=layout+"\n<!-- copia privada -->";await field.fill(borrador);const estado=e.locator("#estado-borradores-privados");await estado.getByText(/Borrador privado confirmado/).waitFor();await e.reload();
    const panel=e.locator("#borradores-privados-copia"),ver=panel.getByRole("button",{name:"Ver copia privada: "+long.at(-1),exact:true}),rec=panel.getByRole("button",{name:"Recuperar borrador: "+long.at(-1),exact:true});
    await ver.waitFor();assert.equal(await e.locator("#vista").evaluate(v=>v.inert),true);await visibleControl(ver);await press(ver);const detalle=panel.getByRole("textbox",{name:"Contenido privado: "+long.at(-1),exact:true});assert.equal(await detalle.inputValue(),borrador);await medir("borrador");await capturar("draft");
    await visibleControl(rec);await press(rec);await e.waitForFunction(()=>!document.querySelector("#vista").inert);assert.equal(await field.inputValue(),borrador);await medir("recuperación");
    assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);console.log(JSON.stringify({width,height,touch,etapa:"PASS audit surfaces",run:true,tree:true,keyboard:true,split:width>=900,design:true,draft:true}));
   }finally{await ctx.close();}
  }
  assert.deepEqual(fail,[],"responsive control or tab visibility regressions");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
