// Both supported editable source roots must select their own values and layout.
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
    const {crearPreviaPanel,candidatosDeLayout}=await import("/previa-panel.js"),{crearLectorValoresDiseno}=await import("/recursos-diseno-copia.mjs"),{mostrarLayoutCopia}=await import("/diseno-copia.mjs");
    const {crearDisenoAndroid,crearCatalogoEstilos}=await import("/android-diseno/index.mjs"),render=await import("/vista-previa.js");
    const opfs=await navigator.storage.getDirectory();
    const manifest='<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.apkc.familias"><application/></manifest>';
    const layout=texto=>'<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical" android:background="#ffffff">'+
      '<TextView android:id="@+id/size" style="@style/Label" android:text="'+texto+'"/>'+
      '<TextView android:id="@+id/explicit" style="@style/Label" android:text="Literal" android:textStyle="italic" android:textSize="20sp" android:visibility="visible"/>'+
      '<TextView android:id="@+id/hidden" style="@style/Hidden" android:text="Oculto"/>'+
      '<TextView android:id="@+id/gone" style="@style/Hidden" android:text="Fuera" android:visibility="gone"/>'+
      '<TextView android:id="@+id/unknown" android:layout_width="120dp" android:layout_height="36dp" android:textSize="@android:dimen/framework_size" android:text="Sin tema"/>'+
      '</LinearLayout>';
    const values=(w,t)=>'<resources><dimen name="width">'+w+'dp</dimen><dimen name="size">'+t+'sp</dimen><dimen name="framework_size">99sp</dimen>'+
       '<style name="Label"><item name="android:layout_width">@dimen/width</item><item name="android:layout_height">48dp</item><item name="android:paddingLeft">8dp</item><item name="android:textSize">@dimen/size</item><item name="android:textColor">#123456</item></style>'+
       '<style name="Hidden" parent="Label"><item name="android:visibility">invisible</item></style></resources>';
    const rels=["AndroidManifest.xml","res/layout/first.xml","res/values/families.xml","src/main/res/layout/main.xml","src/main/res/values/families.xml","build/res/layout/generated.xml"];
    const xmlRoot=layout("Raíz"),xmlSource=layout("Fuente"),vRoot=values(132,18),vSource=values(204,22);
    async function archivo(ruta,crear=false){const piezas=ruta.split("/").filter(Boolean);let d=opfs;for(const p of piezas.slice(0,-1))d=await d.getDirectoryHandle(p,{create:crear});return d.getFileHandle(piezas.at(-1),{create:crear});}
    async function guardar(r,s){const w=await(await archivo(r,true)).createWritable();await w.write(s);await w.close();}
    async function leer(r){return (await(await archivo(r)).getFile()).text();}
    for(const p of ["/proyecto","/copia"])await Promise.all(rels.map((r,i)=>guardar(p+"/"+r,[manifest,xmlRoot,vRoot,xmlSource,vSource,layout("GENERADO")][i])));
    const reads=[];
    const host={arbol:async()=>({nodos:rels.map(r=>({ruta:"/proyecto/"+r}))}),texto:leer,bytes:async r=>{reads.push(r);return new Uint8Array(await (await(await archivo(r)).getFile()).arrayBuffer());}};
    const drafts=new Map(),estadoPestana={ruta:"/proyecto/"+rels[1]};let activo=xmlRoot;
    const panel=crearPreviaPanel({hospedador:host,proyecto:"/proyecto",estadoPestana,editor:{texto:()=>activo},borradorRecurso:r=>drafts.get(r)});
    const lector=crearLectorValoresDiseno({entradas:rels.map(rel=>({rel,ruta:"/copia/"+rel})),borrador:r=>drafts.get(r),leer:async r=>{reads.push(r);return leer(r);}});
    const previa=document.querySelector("#previa-vivo-canvas"),copia=document.querySelector("#copia"),canon=document.querySelector("#canon");
    const attrs=m=>m?m.raiz.hijos.map(n=>({texto:n.texto,tam:n.tamTexto,estilo:n.estiloTexto,visible:n.visibilidad||"visible",rect:n.rect,pad:n.padding})):null;
    async function hash(c){const blob=await new Promise(r=>c.toBlob(r));return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),n=>n.toString(16).padStart(2,"0")).join("");}
    const pix=c=>c.getContext("2d").getImageData(0,0,c.width,c.height).data;
    const count=(x,y)=>{let d=0;if(x.length!==y.length)return -1;for(let i=0;i<x.length;i+=4)if(x.subarray(i,i+4).some((v,j)=>v!==y[i+j]))d++;return d;};
    async function compare(rel,xml,v,w,t){
      estadoPestana.ruta="/proyecto/"+rel;activo=xml;
      await panel.refrescarVivo();
      const recursos=await lector.obtener(rel).promesa;
      const dibujo=mostrarLayoutCopia(copia,xml,rel,recursos);
      if(!dibujo.elementos.length)throw Error(dibujo.mensaje);
      const catalogoEstilos=v===null?null:crearCatalogoEstilos([{ruta:"res/values/families.xml",xml:v}],{paquete:"org.apkc.familias"});
      const ref=crearDisenoAndroid(render).pintarLayout(canon,xml,{manifiesto:manifest,catalogoEstilos,dimenes:v===null?{}:{width:w+"dp",size:t+"sp"}});
      // Unknown @android:dimen/framework_size is never mapped to the
      // identically named local dimension in either host.
      const a=pix(previa),b=pix(copia),c=pix(canon);
      return {legacy:attrs(panel.modeloVivo()),canonical:attrs(ref.modelo),layout:panel.modeloVivo()?.layout||null,hashes:await Promise.all([previa,copia,canon].map(hash)),deltas:[count(a,c),count(b,c)],nota:document.querySelector("#previa-vivo-estado").textContent,copyNota:dibujo.mensaje};
    }
    const base=await compare(rels[1],xmlRoot,vRoot,132,18);
    const initial=await compare(rels[3],xmlSource,vSource,204,22);
    const draft=values(244,26);
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[4],draft);
    const edited=await compare(rels[3],xmlSource,draft,244,26);
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[4],null);
    const conflict=await compare(rels[3],xmlSource,null,0,0);
    const inventario=rels.map(r=>"/proyecto/"+r);
    const candidates=candidatosDeLayout({abierta:"/proyecto/"+rels[3],layout:"src/main/res/layout/main.xml",nodos:inventario,proyecto:"/proyecto"});
    const fallback=candidatosDeLayout({nodos:inventario,proyecto:"/proyecto"});
    const modelPath=candidatosDeLayout({layout:"src/main/res/layout/main.xml",nodos:inventario,proyecto:"/proyecto"});
    const sourceOnly=candidatosDeLayout({nodos:inventario.filter(r=>!r.startsWith("/proyecto/res/")),proyecto:"/proyecto"});
    const generatedOnly=candidatosDeLayout({nodos:[inventario[5]],proyecto:"/proyecto"});
    const generatedModel=candidatosDeLayout({layout:"build/res/layout/generated.xml",proyecto:"/proyecto"});
    return {base,initial,edited,conflict,candidates,fallback,modelPath,sourceOnly,generatedOnly,generatedModel,reads,sourceUnchanged:await leer("/proyecto/"+rels[3])===xmlSource,savedUnchanged:await leer("/proyecto/"+rels[4])===vSource};
   });
   console.log(JSON.stringify({touch,...result}));
   for(const frame of [result.base,result.initial,result.edited,result.conflict]){
     assert.deepEqual(frame.legacy,frame.canonical);
     assert.deepEqual(frame.deltas,[0,0]);assert.equal(new Set(frame.hashes).size,1);
   }
   assert.equal(result.base.canonical[0].rect.ancho,132);
   assert.equal(result.initial.canonical[0].rect.ancho,204);assert.equal(result.edited.canonical[0].rect.ancho,244);
   assert.equal(result.initial.layout,"/proyecto/src/main/res/layout/main.xml");
   assert.equal(result.base.canonical[0].tam,"18dp");assert.equal(result.initial.canonical[0].tam,"22dp");assert.equal(result.edited.canonical[0].tam,"26dp");
   assert.equal(result.initial.canonical[4].tam,"");
   assert.equal(result.initial.canonical[1].tam,"20sp");assert.equal(result.initial.canonical[1].estilo,"italic");
   assert.equal(result.initial.canonical[2].visible,"invisible");assert.equal(result.initial.canonical[3].visible,"gone");
   assert.match(result.conflict.nota,/catálogo incompleto/);assert.match(result.conflict.copyNota,/catálogo incompleto/);
   assert.equal(result.candidates[0],"/proyecto/src/main/res/layout/main.xml");assert.ok(!result.candidates.some(r=>r.includes("/build/")));
   assert.equal(result.fallback[0],"/proyecto/res/layout/first.xml");
   assert.equal(result.modelPath[0],"/proyecto/src/main/res/layout/main.xml");
   assert.equal(result.sourceOnly[0],"/proyecto/src/main/res/layout/main.xml");assert.deepEqual(result.generatedOnly,[]);assert.deepEqual(result.generatedModel,[]);
   assert.ok(!result.reads.some(r=>r.includes("/build/")));assert.ok(result.sourceUnchanged&&result.savedUnchanged);
   await ctx.close();
  }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
