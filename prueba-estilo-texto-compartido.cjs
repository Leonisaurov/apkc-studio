// Consume the exact Emulator fixture from the checked-out evolution pin.
// Studio hosts must preserve the shared renderer's pixels and style values.
const assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path"),http=require("node:http");
const {chromium}=require("playwright");
const root=path.resolve(process.argv[2]||__dirname);
if(!process.argv[3])throw Error("Indica la ruta al fixture de texto de APKC Emulador");
const fixture=path.resolve(process.argv[3]);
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
  const [manifest,layout,values]=await Promise.all(["manifest.xml","layout.xml","values.xml"].map(n=>fs.readFile(path.join(fixture,n),"utf8")));
  await new Promise(r=>server.listen(0,"127.0.0.1",r));browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
  for(const touch of [false,true]){
   const ctx=await browser.newContext({isMobile:touch,hasTouch:touch,viewport:{width:390,height:720},deviceScaleFactor:1});
   const page=await ctx.newPage(),url="http://127.0.0.1:"+server.address().port+"/";
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());await page.goto(url);
   const result=await page.evaluate(async({manifest,layout,values})=>{
    const {crearPreviaPanel}=await import("/previa-panel.js"),{crearLectorValoresDiseno}=await import("/recursos-diseno-copia.mjs"),{mostrarLayoutCopia}=await import("/diseno-copia.mjs");
    const {crearDisenoAndroid,crearCatalogoEstilos}=await import("/android-diseno/index.mjs"),render=await import("/vista-previa.js");
    const opfs=await navigator.storage.getDirectory();
    const rels=["AndroidManifest.xml","res/layout/main.xml","res/values/styles.xml","res/values-night/styles.xml"];
    async function archivo(ruta,crear=false){const piezas=ruta.split("/").filter(Boolean);let d=opfs;for(const p of piezas.slice(0,-1))d=await d.getDirectoryHandle(p,{create:crear});return d.getFileHandle(piezas.at(-1),{create:crear});}
    async function guardar(r,s){const w=await(await archivo(r,true)).createWritable();await w.write(s);await w.close();}
    async function leer(r){return (await(await archivo(r)).getFile()).text();}
    for(const p of ["/proyecto","/copia"])await Promise.all(rels.map((r,i)=>guardar(p+"/"+r,[manifest,layout,values,values.replace("#123456","#ff0000")][i])));
    const host={arbol:async()=>({nodos:rels.map(r=>({ruta:"/proyecto/"+r}))}),texto:leer,bytes:async r=>new Uint8Array(await (await(await archivo(r)).getFile()).arrayBuffer())};
    const drafts=new Map();
    const panel=crearPreviaPanel({hospedador:host,proyecto:"/proyecto",estadoPestana:{ruta:"/proyecto/"+rels[1]},editor:{texto:()=>layout},borradorRecurso:r=>drafts.get(r)});
    const lector=crearLectorValoresDiseno({entradas:rels.map(rel=>({rel,ruta:"/copia/"+rel})),borrador:r=>drafts.get(r),leer:leer});
    const previa=document.querySelector("#previa-vivo-canvas"),copia=document.querySelector("#copia"),canon=document.querySelector("#canon");
    const attrs=m=>m.raiz.hijos.map(n=>[n.tamTexto,n.colorTexto,n.fondo,n.colorPista]);
    async function hash(c){const blob=await new Promise(r=>c.toBlob(r));return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),n=>n.toString(16).padStart(2,"0")).join("");}
    const pix=c=>c.getContext("2d").getImageData(0,0,c.width,c.height).data;
    const count=(x,y)=>{let d=0;if(x.length!==y.length)return -1;for(let i=0;i<x.length;i+=4)if(x.subarray(i,i+4).some((v,j)=>v!==y[i+j]))d++;return d;};
    async function compare(fuente,foreground){
      await panel.refrescarVivo();
      const recursos=await lector.obtener(rels[1]).promesa;
      const dibujo=mostrarLayoutCopia(copia,layout,rels[1],recursos);
      if(!dibujo.elementos.length)throw Error(dibujo.mensaje);
      const catalogoEstilos=fuente===null?null:crearCatalogoEstilos([{ruta:"res/values/styles.xml",xml:fuente}],{paquete:"org.apkc.stylefixture"});
      const ref=crearDisenoAndroid(render).pintarLayout(canon,layout,{manifiesto:manifest,catalogoEstilos,dimenes:fuente===null?{}:{size:"18sp"},colores:fuente===null?{}:{foreground,foreground_alias:"@color/foreground",background:"#ffffff",background_alias:"@color/background"}});
      const a=pix(previa),b=pix(copia),c=pix(canon);
      return {legacy:attrs(panel.modeloVivo()),canonical:attrs(ref.modelo),hashes:await Promise.all([previa,copia,canon].map(hash)),deltas:[count(a,c),count(b,c)],sizes:[previa,copia,canon].map(x=>[x.width,x.height]),copyAttrs:dibujo.elementos.slice(1).map(n=>n.atributos),nota:document.querySelector("#previa-vivo-estado").textContent,copyNota:dibujo.mensaje};
    }
    const initial=await compare(values,"#123456");
    const draft=values.replace("#123456","#234567");
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[2],draft);
    const edited=await compare(draft,"#234567");
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[2],null);
    const conflict=await compare(null,null);
    return {initial,edited,conflict,source:await leer("/proyecto/"+rels[1]),saved:await leer("/proyecto/"+rels[2])};
   },{manifest,layout,values});
   console.log(JSON.stringify({touch,...result,source:undefined,saved:undefined}));
   for(const frame of [result.initial,result.edited,result.conflict]){
     assert.deepEqual(frame.legacy,frame.canonical);
     assert.deepEqual(frame.deltas,[0,0]);assert.equal(new Set(frame.hashes).size,1);
     assert.ok(!frame.copyAttrs[1].some(([k])=>k==="android:textSize"));
   }
   assert.deepEqual(result.initial.canonical.map(n=>n.slice(0,2)),[["24sp","#123456"],["18dp","#123456"],["20sp","#abc"],["18dp","#123456"],["",""],["24sp","#123456"]]);
   assert.equal(result.edited.canonical[0][1],"#234567");
   assert.equal(result.conflict.canonical[0][1],"");
   assert.match(result.conflict.nota,/catálogo incompleto/);assert.match(result.conflict.copyNota,/catálogo incompleto/);
   assert.notEqual(result.initial.hashes[0],result.edited.hashes[0]);
   assert.equal(result.source,layout);assert.equal(result.saved,values);
   await ctx.close();
  }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
