// Source layout document draft stays authoritative even after tab changes.
// A known XML conflict must not silently revive disk or another layout.
const assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path"),http=require("node:http");
const {chromium}=require("playwright");
const root=path.resolve(process.argv[2]||__dirname);
const server=http.createServer(async(q,r)=>{
 const rel=new URL(q.url,"http://localhost").pathname;
 if(rel==="/")return r.writeHead(200,{"Content-Type":"text/html"}).end('<meta name=viewport content="width=device-width,initial-scale=1"><style>body{margin:0}canvas{display:block;width:360px;height:640px}</style><canvas id="previa-vivo-canvas"></canvas><p id="previa-vivo-estado"></p><canvas id="copia"></canvas><canvas id="canon"></canvas>');
 const f=path.resolve(root,"."+rel);
 if(!f.startsWith(root+path.sep)||!/\.(?:mjs|js)$/.test(f))return r.writeHead(404).end();
 try{r.writeHead(200,{"Content-Type":"text/javascript"}).end(await fs.readFile(f));}catch(_){r.writeHead(404).end();}
});
(async()=>{
 let browser;
 try{
  await new Promise(r=>server.listen(0,"127.0.0.1",r));browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
  for(const touch of [false,true]){
   const ctx=await browser.newContext({isMobile:touch,hasTouch:touch,viewport:{width:390,height:720},deviceScaleFactor:1});
   const page=await ctx.newPage(),url="http://127.0.0.1:"+server.address().port+"/";
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());await page.goto(url);
   const result=await page.evaluate(async()=>{
    const {crearPreviaPanel}=await import("/previa-panel.js"),{crearLectorValoresDiseno}=await import("/recursos-diseno-copia.mjs"),{mostrarLayoutCopia,limpiarLienzoDiseno}=await import("/diseno-copia.mjs");
    const {crearDisenoAndroid}=await import("/android-diseno/index.mjs"),render=await import("/vista-previa.js");
    const opfs=await navigator.storage.getDirectory();
    const manifest='<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.apkc.borrador"><application/></manifest>';
    const wrap=children=>'<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical" android:background="#ffffff">'+children+"</LinearLayout>";
    const label='<TextView android:id="@+id/title" android:layout_width="@dimen/ancho" android:layout_height="42dp" android:text="@string/titulo" android:textSize="16sp" android:textColor="#223344"/>';
    const divider='<View android:id="@+id/box" android:layout_width="130dp" android:layout_height="20dp" android:background="#ff0000"/>';
    const saved=wrap(label+divider);
    const draft=wrap(label.replace('16sp','26sp').replace('android:textColor="#223344"','android:textColor="#123456" android:textStyle="bold"')+divider.replace('/>',' android:visibility="gone"/>')+'<Button android:layout_width="120dp" android:layout_height="48dp" android:text="Nuevo"/>');
    const alternate=wrap('<TextView android:layout_width="120dp" android:layout_height="48dp" android:text="Otro layout"/>');
    const values='<resources><dimen name="ancho">180dp</dimen><string name="titulo">Diseño</string></resources>';
    const rels=["AndroidManifest.xml","res/layout/main.xml","res/layout/otro.xml","res/values/panel.xml"];
    async function archivo(ruta,crear=false){const piezas=ruta.split("/").filter(Boolean);let d=opfs;for(const p of piezas.slice(0,-1))d=await d.getDirectoryHandle(p,{create:crear});return d.getFileHandle(piezas.at(-1),{create:crear});}
    async function guardar(r,s){const w=await(await archivo(r,true)).createWritable();await w.write(s);await w.close();}
    async function leer(r){return (await(await archivo(r)).getFile()).text();}
    for(const p of ["/proyecto","/copia"])await Promise.all(rels.map((r,i)=>guardar(p+"/"+r,[manifest,saved,alternate,values][i])));
    const reads=[],drafts=new Map(),estadoPestana={ruta:"/proyecto/"+rels[1]};let activo=saved;
    const host={arbol:async()=>({nodos:rels.map(r=>({ruta:"/proyecto/"+r}))}),texto:leer,bytes:async r=>{reads.push(r);return new Uint8Array(await (await(await archivo(r)).getFile()).arrayBuffer());}};
    const panel=crearPreviaPanel({hospedador:host,proyecto:"/proyecto",estadoPestana,editor:{texto:()=>activo},borradorRecurso:r=>drafts.get(r)});
    const lector=crearLectorValoresDiseno({entradas:rels.map(rel=>({rel,ruta:"/copia/"+rel})),borrador:r=>drafts.get(r),leer:leer});
    const previa=document.querySelector("#previa-vivo-canvas"),copia=document.querySelector("#copia"),canon=document.querySelector("#canon");
    const attrs=m=>m?m.raiz.hijos.map(n=>({tipo:n.tipo,texto:n.texto,tam:n.tamTexto,estilo:n.estiloTexto,visible:n.visibilidad||"visible",rect:n.rect})):null;
    const pix=c=>c.getContext("2d").getImageData(0,0,c.width,c.height).data;
    const count=(x,y)=>{let d=0;if(x.length!==y.length)return -1;for(let i=0;i<x.length;i+=4)if(x.subarray(i,i+4).some((v,j)=>v!==y[i+j]))d++;return d;};
    const nota=()=>document.querySelector("#previa-vivo-estado").textContent;
    async function compare(xml){
      const desde=reads.length;
      await panel.refrescarVivo();
      const recursos=await lector.obtener(rels[1]).promesa;
      const dibujo=mostrarLayoutCopia(copia,xml,rels[1],recursos);
      if(!dibujo.elementos.length)throw Error(dibujo.mensaje);
      const ref=crearDisenoAndroid(render).pintarLayout(canon,xml,{manifiesto:manifest,strings:{titulo:"Diseño"},dimenes:{ancho:"180dp"}});
      const a=pix(previa),b=pix(copia),c=pix(canon);
      return {legacy:attrs(panel.modeloVivo()),canonical:attrs(ref.modelo),deltas:[count(a,c),count(b,c)],reads:reads.slice(desde),nota:nota()};
    }
    async function conflict(){
      const desde=reads.length;
      await panel.refrescarVivo();
      // The copy host's renovarDiseno checks XML conflict before renderer
      // invocation and calls limpiarDiseno / limpiarLienzoDiseno.
      limpiarLienzoDiseno(copia);
      const a=pix(previa),vacío=new Uint8ClampedArray(a.length);
      return {legacy:attrs(panel.modeloVivo()),copyHidden:copia.hidden,delta:count(a,vacío),reads:reads.slice(desde),nota:nota()};
    }
    const initial=await compare(saved);
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[1],draft);
    activo=draft;
    const activeDraft=await compare(draft);
    const lastGood=pix(previa);
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[1],"<LinearLayout");
    activo="<LinearLayout";await panel.refrescarVivo();
    const malformed={legacy:attrs(panel.modeloVivo()),delta:count(lastGood,pix(previa)),nota:nota()};
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[1],draft);
    estadoPestana.ruta="/proyecto/"+rels[3];activo=values;
    const inactiveDraft=await compare(draft);
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[1],null);
    const inactiveConflict=await conflict();
    estadoPestana.ruta="/proyecto/"+rels[1];activo=draft;
    const activeConflict=await conflict();
    for(const p of ["/proyecto","/copia"])drafts.delete(p+"/"+rels[1]);
    activo=saved;
    const restored=await compare(saved);
    // A layout draft is replaced by a conflict while the values snapshot
    // is still loading. An older refresh must neither paint nor read disk.
    let entra,libera,pausar=true;
    const entrada=new Promise(r=>entra=r),barrera=new Promise(r=>libera=r);
    const hostRace={...host,bytes:async r=>{if(pausar&&r==="/proyecto/"+rels[3]){pausar=false;entra();await barrera;}return host.bytes(r);}};
    const panelRace=crearPreviaPanel({hospedador:hostRace,proyecto:"/proyecto",estadoPestana,editor:{texto:()=>activo},borradorRecurso:r=>drafts.get(r)});
    activo=draft;drafts.set("/proyecto/"+rels[1],draft);
    const pending=panelRace.refrescarVivo();await entrada;
    drafts.set("/proyecto/"+rels[1],null);libera();await pending;
    const stale=pix(previa),race={legacy:attrs(panelRace.modeloVivo()),nota:nota(),delta:count(stale,new Uint8ClampedArray(stale.length))};
    drafts.delete("/proyecto/"+rels[1]);activo=saved;await panelRace.refrescarVivo();
    const recovery=attrs(panelRace.modeloVivo()),recoveryDelta=count(pix(previa),pix(canon));
    return {initial,activeDraft,malformed,inactiveDraft,inactiveConflict,activeConflict,restored,race,recovery,recoveryDelta,sourceUnchanged:await leer("/proyecto/"+rels[1])===saved};
   });
   console.log(JSON.stringify({touch,...result}));
   for(const frame of [result.initial,result.activeDraft,result.inactiveDraft,result.restored]){
     assert.deepEqual(frame.legacy,frame.canonical);assert.deepEqual(frame.deltas,[0,0]);
   }
   assert.equal(result.initial.canonical[0].tam,"16sp");assert.equal(result.activeDraft.canonical[0].tam,"26sp");
   assert.deepEqual(result.malformed.legacy,result.activeDraft.canonical);assert.equal(result.malformed.delta,0);assert.match(result.malformed.nota,/XML inválido.*último render/);
   assert.equal(result.inactiveDraft.canonical[1].visible,"gone");assert.equal(result.inactiveDraft.canonical[2].texto,"Nuevo");
   assert.ok(!result.inactiveDraft.reads.some(r=>r.endsWith("/res/layout/main.xml")));
   for(const c of [result.inactiveConflict,result.activeConflict]){
     assert.equal(c.legacy,null);assert.equal(c.copyHidden,true);assert.equal(c.delta,0);
     assert.match(c.nota,/conflicto del XML/i);assert.ok(!c.reads.some(r=>r.includes("/res/layout/")));
   }
   assert.equal(result.race.legacy,null);assert.equal(result.race.delta,0);assert.match(result.race.nota,/conflicto del XML/i);
   assert.deepEqual(result.recovery,result.initial.canonical);assert.equal(result.recoveryDelta,0);
   assert.ok(result.sourceUnchanged);
   await ctx.close();
  }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
