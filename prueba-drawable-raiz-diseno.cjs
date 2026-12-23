const assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path"),http=require("node:http");
const {chromium}=require("playwright");
const root=path.resolve(process.argv[2]||__dirname);
const server=http.createServer(async(q,r)=>{
 const rel=new URL(q.url,"http://localhost").pathname;
 if(rel==="/")return r.writeHead(200,{"Content-Type":"text/html"}).end('<meta name=viewport content="width=device-width,initial-scale=1"><style>body{margin:0}canvas{display:block;width:360px;height:640px}</style><canvas id="previa-vivo-canvas"></canvas><p id="previa-vivo-estado"></p><canvas id="copia"></canvas>');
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
    const {crearPreviaPanel}=await import("/previa-panel.js"),{crearLectorValoresDiseno}=await import("/recursos-diseno-copia.mjs"),{mostrarLayoutCopia}=await import("/diseno-copia.mjs");
    const opfs=await navigator.storage.getDirectory();
    const manifest='<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.apkc.drawable"><application/></manifest>';
    const layout=(name)=>'<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:orientation="vertical" android:layout_width="match_parent" android:layout_height="match_parent" android:background="#ffffff">'+[1,2].map(i=>'<ImageView android:id="@+id/i'+i+'" android:layout_width="80dp" android:layout_height="80dp" android:src="@drawable/'+name+'"/>').join("")+'</LinearLayout>';
    async function archivo(ruta,crear=false){const piezas=ruta.split("/").filter(Boolean);let d=opfs;for(const p of piezas.slice(0,-1))d=await d.getDirectoryHandle(p,{create:crear});return d.getFileHandle(piezas.at(-1),{create:crear});}
    async function guardar(r,s){const w=await(await archivo(r,true)).createWritable();await w.write(s);await w.close();}
    async function leer(r){return (await(await archivo(r)).getFile()).text();}
    async function png(color){const c=document.createElement("canvas");c.width=c.height=12;const g=c.getContext("2d");g.fillStyle=color;g.fillRect(0,0,12,12);return new Promise(r=>c.toBlob(r,"image/png"));}
    const red=await png("#ff0000"),blue=await png("#0000ff"),green=await png("#00ff00"),purple=await png("#aa00ff");
    const rootLayout="res/layout/main.xml",sourceLayout="src/main/res/layout/main.xml";
    const rootPng="res/drawable/same.png",sourcePng="src/main/res/drawable/same.png",otherPng="src/main/res/drawable/other.png";
    const rels=["AndroidManifest.xml",rootLayout,sourceLayout,rootPng,sourcePng,otherPng];
    for(const p of ["/proyecto","/copia"])await Promise.all(rels.map((r,i)=>guardar(p+"/"+r,[manifest,layout("same"),layout("same"),red,blue,green][i])));
    const reads=[],drafts=new Map(),estadoPestana={ruta:"/proyecto/"+rootLayout};let activo=layout("same"),pausa=null;
    const host={arbol:async()=>({nodos:rels.map(r=>({ruta:"/proyecto/"+r}))}),texto:leer,bytes:async r=>{reads.push(r);if(pausa&&r===pausa.ruta){const p=pausa;pausa=null;p.entra();await p.espera;}return new Uint8Array(await (await(await archivo(r)).getFile()).arrayBuffer());}};
    const panel=crearPreviaPanel({hospedador:host,proyecto:"/proyecto",estadoPestana,editor:{texto:()=>activo},borradorRecurso:r=>drafts.get(r)});
    const lector=crearLectorValoresDiseno({entradas:rels.map(rel=>({rel,ruta:"/copia/"+rel})),borrador:r=>drafts.get(r),leer:leer});
    const previa=document.querySelector("#previa-vivo-canvas"),copia=document.querySelector("#copia");
    const pix=c=>c.getContext("2d").getImageData(0,0,c.width,c.height).data;
    const count=(x,y)=>{let d=0;if(x.length!==y.length)return -1;for(let i=0;i<x.length;i+=4)if(x.subarray(i,i+4).some((v,j)=>v!==y[i+j]))d++;return d;};
    const center=c=>[Array.from(c.getContext("2d").getImageData(40,40,1,1).data),Array.from(c.getContext("2d").getImageData(40,120,1,1).data)];
    async function shot(rel,xml){
      const desde=reads.length;estadoPestana.ruta="/proyecto/"+rel;activo=xml;
      await panel.refrescarVivo();
      const recursos=await lector.obtener(rel).promesa;
      const prefix=rel.startsWith("src/main/")?"src/main/":"";
      const r=mostrarLayoutCopia(copia,xml,rel,recursos,{
        leerPng:async nombre=>{const ruta="/copia/"+prefix+"res/drawable/"+nombre+".png";if(drafts.get(ruta)!==undefined)throw Error("Imagen con conflicto o borrador no binario");return (await archivo(ruta)).getFile();}
      });
      if(!r.elementos.length||!r.actualizarImagenes)throw Error(r.mensaje);
      await r.actualizarImagenes();
      return {legacy:center(previa),copy:center(copia),delta:count(pix(previa),pix(copia)),reads:reads.slice(desde).filter(r=>r.includes("/drawable/")),layout:panel.modeloVivo()?.layout};
    }
    const initial=await shot(rootLayout,layout("same"));
    const source=await shot(sourceLayout,layout("same"));
    const draft=await shot(sourceLayout,layout("other"));
    for(const p of ["/proyecto","/copia"])await guardar(p+"/"+sourcePng,purple);
    const updated=await shot(sourceLayout,layout("same"));
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+sourcePng,null);
    const conflict=await shot(sourceLayout,layout("same"));
    // A text editor cannot supply a valid binary image draft; never reread disk.
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+sourcePng,"borrador no binario");
    const unsupported=await shot(sourceLayout,layout("same"));
    for(const p of ["/proyecto","/copia"])drafts.delete(p+"/"+sourcePng);
    const restored=await shot(sourceLayout,layout("same"));
    const rootAgain=await shot(rootLayout,layout("same"));
    let entra,libera;
    const entrada=new Promise(r=>entra=r),espera=new Promise(r=>libera=r);
    pausa={ruta:"/proyecto/"+sourcePng,entra,espera};
    estadoPestana.ruta="/proyecto/"+sourceLayout;activo=layout("same");
    const atrasado=panel.refrescarVivo();await entrada;
    const ganador=await shot(rootLayout,layout("same"));
    libera();await atrasado;
    const race={layout:panel.modeloVivo()?.layout,pixels:center(previa),expected:ganador.copy};
    return {frames:{initial,source,draft,updated,conflict,unsupported,restored,rootAgain},race,sourceUnchanged:await leer("/proyecto/"+sourceLayout)===layout("same")};
   });
   console.log(JSON.stringify({touch,...result}));
   const {frames,race}=result;
   for(const frame of Object.values(frames)){
     assert.equal(frame.delta,0);assert.deepEqual(frame.legacy,frame.copy);
     assert.ok(frame.reads.length<=1,"each repeated drawable read at most once per frame");
   }
   assert.deepEqual(frames.initial.legacy,[[255,0,0,255],[255,0,0,255]]);
   assert.deepEqual(frames.source.legacy,[[0,0,255,255],[0,0,255,255]]);
   assert.deepEqual(frames.draft.legacy,[[0,255,0,255],[0,255,0,255]]);
   assert.deepEqual(frames.updated.legacy,[[170,0,255,255],[170,0,255,255]]);
   assert.equal(frames.conflict.reads.length,0);assert.equal(frames.unsupported.reads.length,0);assert.deepEqual(frames.unsupported.legacy,frames.conflict.legacy);assert.notDeepEqual(frames.conflict.legacy,frames.updated.legacy);
   assert.deepEqual(frames.restored.legacy,frames.updated.legacy);
   assert.deepEqual(frames.rootAgain.legacy,frames.initial.legacy);
   assert.equal(race.layout,"/proyecto/res/layout/main.xml");assert.deepEqual(race.pixels,race.expected);
   assert.ok(result.sourceUnchanged);
   await ctx.close();
  }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
