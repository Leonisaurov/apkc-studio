// Both Studio Design surfaces consume exactly the same bounded base snapshot.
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
    const {crearPreviaPanel}=await import("/previa-panel.js"),{crearLectorValoresDiseno}=await import("/recursos-diseno-copia.mjs"),{mostrarLayoutCopia}=await import("/diseno-copia.mjs");
    const {crearDisenoAndroid}=await import("/android-diseno/index.mjs"),render=await import("/vista-previa.js");
    const opfs=await navigator.storage.getDirectory();
    const manifest='<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.apkc.textos"><application/></manifest>';
    const label=(value)=>'<TextView android:layout_width="240dp" android:layout_height="42dp" android:text="'+value+'"/>';
    const layout='<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical" android:background="#ffffff">'+
      label("@string/label")+'<EditText android:layout_width="240dp" android:layout_height="48dp" android:hint="@string/hint"/>'+
      ["@string/base","@string/alias","@string/theme","@string/variant_only","@string/duplicate","@string/missing","Literal"].map(label).join("")+"</LinearLayout>";
    const messages='<resources><string name="label">Hola &amp; adiós</string><string name="hint">Escribe aquí</string><string name="duplicate">A</string></resources>';
    const strings='<resources><string name="base">Base</string><string name="alias">@string/label</string><string name="theme">?attr/title</string><string name="duplicate">B</string></resources>';
    const variant='<resources><string name="label">No usar variante</string><string name="variant_only">Sólo variante</string></resources>';
    const rels=["AndroidManifest.xml","res/layout/main.xml","res/values/messages.xml","res/values/strings.xml","res/values-es/strings.xml"];
    async function archivo(ruta,crear=false){const piezas=ruta.split("/").filter(Boolean);let d=opfs;for(const p of piezas.slice(0,-1))d=await d.getDirectoryHandle(p,{create:crear});return d.getFileHandle(piezas.at(-1),{create:crear});}
    async function guardar(r,s){const w=await(await archivo(r,true)).createWritable();await w.write(s);await w.close();}
    async function leer(r){return (await(await archivo(r)).getFile()).text();}
    for(const p of ["/proyecto","/copia"])await Promise.all(rels.map((r,i)=>guardar(p+"/"+r,[manifest,layout,messages,strings,variant][i])));
    const reads=[];
    const host={arbol:async()=>({nodos:rels.map(r=>({ruta:"/proyecto/"+r}))}),texto:async r=>{reads.push(r);return leer(r);},bytes:async r=>{reads.push(r);return new Uint8Array(await (await(await archivo(r)).getFile()).arrayBuffer());}};
    const drafts=new Map();
    const panel=crearPreviaPanel({hospedador:host,proyecto:"/proyecto",estadoPestana:{ruta:"/proyecto/"+rels[1]},editor:{texto:()=>layout},borradorRecurso:r=>drafts.get(r)});
    const lector=crearLectorValoresDiseno({entradas:rels.map(rel=>({rel,ruta:"/copia/"+rel})),borrador:r=>drafts.get(r),leer:async r=>{reads.push(r);return leer(r);}});
    const previa=document.querySelector("#previa-vivo-canvas"),copia=document.querySelector("#copia"),canon=document.querySelector("#canon");
    const attrs=m=>({labels:m.raiz.hijos.map(n=>[n.texto,n.pista]),sinStrings:m.sinStrings});
    async function hash(c){const blob=await new Promise(r=>c.toBlob(r));return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),n=>n.toString(16).padStart(2,"0")).join("");}
    const pix=c=>c.getContext("2d").getImageData(0,0,c.width,c.height).data;
    const count=(x,y)=>{let d=0;if(x.length!==y.length)return -1;for(let i=0;i<x.length;i+=4)if(x.subarray(i,i+4).some((v,j)=>v!==y[i+j]))d++;return d;};
    async function compare(strings){
      await panel.refrescarVivo();
      const recursos=await lector.obtener(rels[1]).promesa;
      const dibujo=mostrarLayoutCopia(copia,layout,rels[1],recursos);
      if(!dibujo.elementos.length)throw Error(dibujo.mensaje);
      const ref=crearDisenoAndroid(render).pintarLayout(canon,layout,{manifiesto:manifest,strings});
      const a=pix(previa),b=pix(copia),c=pix(canon);
      return {legacy:attrs(panel.modeloVivo()),canonical:attrs(ref.modelo),hashes:await Promise.all([previa,copia,canon].map(hash)),deltas:[count(a,c),count(b,c)],resolved:recursos.strings,nota:document.querySelector("#previa-vivo-estado").textContent,copyNota:dibujo.mensaje};
    }
    const initial=await compare({label:"Hola & adiós",hint:"Escribe aquí",base:"Base"});
    const editedSource=messages.replace("Hola &amp; adiós","Texto nuevo").replace("Escribe aquí","Pista nueva");
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[2],editedSource);
    const edited=await compare({label:"Texto nuevo",hint:"Pista nueva",base:"Base"});
    for(const p of ["/proyecto","/copia"])drafts.set(p+"/"+rels[2],null);
    // Duplicate becomes resolvable only if one declaration is no longer available
    // in the canonical partial snapshot, exactly as copy Design already behaves.
    const conflict=await compare({base:"Base",duplicate:"B"});
    return {initial,edited,conflict,reads,sourceUnchanged:await leer("/proyecto/"+rels[1])===layout,savedUnchanged:await leer("/proyecto/"+rels[2])===messages};
   });
   console.log(JSON.stringify({touch,...result}));
   for(const frame of [result.initial,result.edited,result.conflict]){
     assert.deepEqual(frame.legacy,frame.canonical);
     assert.deepEqual(frame.deltas,[0,0]);assert.equal(new Set(frame.hashes).size,1);
   }
   assert.deepEqual(result.initial.canonical.labels,[["Hola & adiós",""],["","Escribe aquí"],["Base",""],["",""],["",""],["",""],["",""],["",""],["Literal",""]]);
   assert.equal(result.initial.canonical.sinStrings,5);
   assert.equal(result.edited.canonical.labels[0][0],"Texto nuevo");assert.equal(result.edited.canonical.labels[1][1],"Pista nueva");
   assert.equal(result.conflict.canonical.labels[0][0],"");assert.equal(result.conflict.canonical.labels[1][1],"");
   assert.notEqual(result.initial.hashes[0],result.edited.hashes[0]);
   assert.ok(!result.reads.some(r=>r.includes("values-es")));
   assert.ok(result.sourceUnchanged&&result.savedUnchanged);
   await ctx.close();
  }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
