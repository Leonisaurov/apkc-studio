// Actual legacy/copy consumer modules + Canvas on independent OPFS projects.
const assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path"),http=require("node:http");
const {chromium}=require("playwright");
const root=path.resolve(process.argv[2]||__dirname),baseline=process.env.APKC_BASELINE_HOST?path.resolve(process.env.APKC_BASELINE_HOST):null;
const hostFiles=new Set(["/previa-panel.js","/recursos-diseno-copia.mjs","/diseno-copia.mjs"]);
const server=http.createServer(async(q,r)=>{
 const rel=new URL(q.url,"http://localhost").pathname;
 if(rel==="/")return r.writeHead(200,{"Content-Type":"text/html"}).end('<meta name=viewport content="width=device-width,initial-scale=1"><style>body{margin:0}canvas{display:block;width:360px;height:640px}</style><canvas id="previa-vivo-canvas"></canvas><p id="previa-vivo-estado"></p><canvas id="copia"></canvas>');
 const origen=baseline&&hostFiles.has(rel)?baseline:root,f=path.resolve(origen,"."+rel);
 if(!f.startsWith(origen+path.sep)||!(/\.(?:mjs|js)$/.test(f)))return r.writeHead(404).end();
 try{r.writeHead(200,{"Content-Type":"text/javascript"}).end(await fs.readFile(f));}catch(_){r.writeHead(404).end();}
});
(async()=>{
 let browser;
 try{
  await new Promise(r=>server.listen(0,"127.0.0.1",r));browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
  for(const touch of [false,true]){
   const ctx=await browser.newContext({isMobile:touch,hasTouch:touch,viewport:{width:390,height:720},deviceScaleFactor:1}),page=await ctx.newPage();
   const url="http://127.0.0.1:"+server.address().port+"/";await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
   await page.goto(url);
   const medidas=process.env.APKC_LAYOUTPARAMS_FIXTURE==="1";
   const result=await page.evaluate(async ({capturar,medidas})=>{
    const {crearPreviaPanel}=await import("/previa-panel.js"),{crearLectorValoresDiseno}=await import("/recursos-diseno-copia.mjs"),{mostrarLayoutCopia}=await import("/diseno-copia.mjs");
    const opfs=await navigator.storage.getDirectory(),ns="http://schemas.android.com/apk/res/android";
    const manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.fixture"><uses-sdk android:targetSdkVersion="34"/><application android:supportsRtl="true"/></manifest>';
    const layout='<LinearLayout xmlns:android="'+ns+'" android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical" android:background="#ffffff"><TextView style="@style/Alternate" '+(medidas?'android:background="#f0e0ff"':'android:layout_width="240dp" android:layout_height="40dp"')+' android:paddingEnd="14dp" android:textColor="#000000" android:textSize="16sp" android:text="Style"/></LinearLayout>';
    const base='<resources><style name="Base"><item name="android:paddingStart">20dp</item><item name="android:paddingEnd">6dp</item><item name="android:layoutDirection">rtl</item><item name="android:layout_marginLeft">4dp</item></style><style name="Base.Child"><item name="android:paddingStart">0dp</item></style></resources>';
    const alt='<resources><style name="Alternate" parent="@style/Base.Child">'+(medidas?'<item name="android:layout_width">240dp</item><item name="android:layout_height">40dp</item>':'')+'<item name="android:paddingEnd">11dp</item><item name="android:layout_marginEnd">9dp</item></style></resources>';
    const draft=alt.replace(">9dp<",">19dp<"),legacyManifest=manifest.replace('supportsRtl="true"','supportsRtl="false"');
    const rels=["AndroidManifest.xml","res/layout/main.xml","res/values/base.xml","res/values/extra.xml","res/values-night/base.xml"];
    async function archivo(ruta,crear=false){const piezas=ruta.split("/").filter(Boolean);let d=opfs;for(const p of piezas.slice(0,-1))d=await d.getDirectoryHandle(p,{create:crear});return d.getFileHandle(piezas.at(-1),{create:crear});}
    async function guardar(r,s){const w=await(await archivo(r,true)).createWritable();await w.write(s);await w.close();}
    async function leer(r){return (await(await archivo(r)).getFile()).text();}
    for(const p of ["/proyecto","/copia"]){
      await Promise.all(rels.map((r,i)=>guardar(p+"/"+r,[manifest,layout,base,alt,'<resources><style name="Alternate"><item name="android:paddingLeft">99dp</item></style></resources>'][i])));
    }
    const legacyReads=[],copyReads=[],draftsLegacy=new Map(),draftsCopy=new Map();
    const host={arbol:async()=>({nodos:rels.map(r=>({ruta:"/proyecto/"+r})).concat([{ruta:"/copia/res/values/extra.xml"}])}),
       texto:leer,bytes:async r=>{legacyReads.push(r);return new Uint8Array(await(await archivo(r)).getFile().then(f=>f.arrayBuffer()));}};
    const estado={ruta:"/proyecto/res/layout/main.xml"},panel=crearPreviaPanel({hospedador:host,proyecto:"/proyecto",estadoPestana:estado,editor:{texto:()=>layout},borradorRecurso:r=>draftsLegacy.get(r)});
    const versionados=[];
    const leerCopia=async r=>{copyReads.push(r);return leer(r);};
    const lector=crearLectorValoresDiseno({
      entradas:rels.map(rel=>({rel,ruta:"/copia/"+rel})),borrador:r=>draftsCopy.get(r),leer:capturar?()=>{throw Error("el lector vivo no estaba autorizado")}:leerCopia,
      ...(capturar?{documento:r=>({ruta:r,texto:draftsCopy.get(r)}),capturar:async()=>{
        const revision=versionados.length+1,m=new Map();
        for(const i of [0,2,3])m.set("/copia/"+rels[i],await leerCopia("/copia/"+rels[i]));
        versionados.push(revision);
        return {revision,leer:async r=>m.get(r),validarDocumento:async d=>d.texto===draftsCopy.get(d.ruta),sigueVigente:async()=>true};
      }}:{}),
    });
    const copia=document.querySelector("#copia"),previa=document.querySelector("#previa-vivo-canvas");
    function tinta(c){
      const h=Math.round(40*c.height/640),{data}=c.getContext("2d").getImageData(0,0,c.width,h);
      let x=c.width,z=-1;for(let j=0;j<h;j++)for(let i=0;i<c.width;i++){const a=(j*c.width+i)*4;if(data[a]<90&&data[a+1]<90&&data[a+2]<90){x=Math.min(x,i);z=Math.max(z,i);}}
      return [Math.round(x*360/c.width),Math.round(z*360/c.width)];
    }
    function pixel(c,x,y){return Array.from(c.getContext("2d").getImageData(Math.round(x*c.width/360),Math.round(y*c.height/640),1,1).data);}
    function caja(c){return [pixel(c,220,30),pixel(c,270,30),pixel(c,220,45)];}
    function snapshot(modelo){const n=modelo?.raiz.hijos[0];return {rect:n?.rect,pad:n?.padding,estado:n?.estiloGeometria?.estado};}
    async function legacy(){await panel.refrescarVivo();return {modelo:snapshot(panel.modeloVivo()),tinta:tinta(previa),caja:caja(previa),nota:document.querySelector("#previa-vivo-estado").textContent};}
    async function copy(){const rsrc=await lector.obtener(rels[1]).promesa,r=mostrarLayoutCopia(copia,layout,rels[1],rsrc);
      if(!r.elementos.length)throw Error(r.mensaje);return {tinta:tinta(copia),caja:caja(copia),nota:r.mensaje,attrs:r.elementos[1].atributos};}
    const initial=[await legacy(),await copy()];
    draftsLegacy.set("/proyecto/"+rels[3],draft);draftsCopy.set("/copia/"+rels[3],draft);const drafts=[await legacy(),await copy()];
    draftsLegacy.set("/proyecto/"+rels[3],null);draftsCopy.set("/copia/"+rels[3],null);const conflictos=[await legacy(),await copy()];
    draftsLegacy.delete("/proyecto/"+rels[3]);draftsCopy.delete("/copia/"+rels[3]);
    draftsLegacy.set("/proyecto/"+rels[0],legacyManifest);draftsCopy.set("/copia/"+rels[0],legacyManifest);const compat=[await legacy(),await copy()];
    draftsLegacy.set("/proyecto/"+rels[0],null);draftsCopy.set("/copia/"+rels[0],null);const manifiestos=[await legacy(),await copy()];
    // Read barrier: the draft changes while a separate panel is loading
    // values. The old snapshot must not paint over the new one.
    let desbloquear,entrar,espera=true;
    const entrada=new Promise(r=>entrar=r),barrera=new Promise(r=>desbloquear=r);
    const draftRace=new Map();
    const hostRace={...host,bytes:async r=>{if(espera&&r==="/proyecto/"+rels[3]){espera=false;entrar();await barrera;}return host.bytes(r);}};
    const panelRace=crearPreviaPanel({hospedador:hostRace,proyecto:"/proyecto",estadoPestana:estado,editor:{texto:()=>layout},borradorRecurso:r=>draftRace.get(r)});
    // Baseline never reads style values. Only exercise barrier if reader available.
    let race=null;
    if(initial[0].modelo.estado){
      const pending=panelRace.refrescarVivo();await entrada;
      draftRace.set("/proyecto/"+rels[3],draft);desbloquear();await pending;
      const vieja=snapshot(panelRace.modeloVivo());
      await panelRace.refrescarVivo();
      race={vieja,nueva:snapshot(panelRace.modeloVivo())};
    }
    return {initial,drafts,conflictos,compat,manifiestos,race,legacyReads,copyReads,versionados,guardados:[await leer("/proyecto/"+rels[3]),await leer("/copia/"+rels[3])],alt};
   },{capturar:process.env.APKC_ESTILO_CAPTURA==="1",medidas});
   console.log(JSON.stringify({touch,medidas,...result}));
   if(baseline){
     assert.equal(result.initial[0].modelo.rect.x,0);
     assert.ok(result.initial[0].tinta[0]<5&&result.initial[1].tinta[0]<5);
   }else{
     const expected=(s,x,pad)=>{assert.equal(s[0].modelo.rect.x,x);assert.deepEqual(s[0].modelo.pad,pad);assert.ok(Math.abs(s[0].tinta[0]-s[1].tinta[0])<=1);};
     if(medidas){
       assert.equal(result.initial[0].modelo.rect.ancho,240);
       assert.equal(result.initial[0].modelo.rect.alto,40);
       assert.ok(!result.initial[1].attrs.some(([k])=>k==="android:layout_width"||k==="android:layout_height"));
       for(const superficie of result.initial)assert.deepEqual(superficie.caja,[[240,224,255,255],[255,255,255,255],[255,255,255,255]]);
     }
     expected(result.initial,9,{izq:14,der:0,arriba:0,abajo:0});
     expected(result.drafts,19,{izq:14,der:0,arriba:0,abajo:0});
     assert.equal(result.drafts[0].tinta[0]-result.initial[0].tinta[0],10);
     expected(result.conflictos,0,{izq:0,der:14,arriba:0,abajo:0});
     assert.match(result.conflictos[0].nota,/catálogo incompleto/);assert.match(result.conflictos[1].nota,/catálogo incompleto/);
     expected(result.compat,4,{izq:0,der:14,arriba:0,abajo:0});
     assert.match(result.manifiestos[0].nota,/sin paquete confirmado/);assert.match(result.manifiestos[1].nota,/sin paquete confirmado/);
     assert.ok(!result.race.vieja.rect||result.race.vieja.rect.x===19,"stale style must not paint");
     assert.equal(result.race.nueva.rect.x,19);
     assert.ok(!result.legacyReads.some(r=>r.includes("values-night")||r.startsWith("/copia")));
     assert.ok(!result.copyReads.some(r=>r.includes("values-night")||r.startsWith("/proyecto")));
     assert.ok(!result.initial[1].attrs.some(([k])=>k==="android:layout_marginEnd"));
     if(process.env.APKC_ESTILO_CAPTURA==="1")assert.ok(result.versionados.length>=5);
   }
   assert.deepEqual(result.guardados,[result.alt,result.alt]);
   await ctx.close();
  }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
