// Real Studio consumer modules, Canvas and OPFS in an isolated browser origin.
// No compiler, network services or provider registry is needed for live design.
const assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path"),http=require("node:http");
const {chromium}=require("playwright");
const root=path.resolve(process.argv[2]||__dirname);
const baselineHost=process.env.APKC_BASELINE_HOST?path.resolve(process.env.APKC_BASELINE_HOST):null;
const hostFiles=new Set(["/previa-panel.js","/recursos-diseno-copia.mjs","/diseno-copia.mjs"]);
const server=http.createServer(async(q,r)=>{
 const rel=new URL(q.url,"http://localhost").pathname;
 if(rel==="/")return r.writeHead(200,{"Content-Type":"text/html"}).end('<meta name=viewport content="width=device-width,initial-scale=1"><style>body{margin:0}canvas{display:block;width:360px;height:640px}</style><canvas id="previa-vivo-canvas"></canvas><p id="previa-vivo-estado"></p><canvas id="copia"></canvas>');
 const origen=baselineHost&&hostFiles.has(rel)?baselineHost:root;
 const f=path.resolve(origen,"."+rel);
 if(!f.startsWith(origen+path.sep)||!(/\.(?:mjs|js)$/.test(f)))return r.writeHead(404).end();
 try{r.writeHead(200,{"Content-Type":"text/javascript"}).end(await fs.readFile(f));}catch(_){r.writeHead(404).end();}
});
(async()=>{
 let browser;
 try{
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
  for(const touch of [false,true]){
   const ctx=await browser.newContext({isMobile:touch,hasTouch:touch,viewport:{width:390,height:720},deviceScaleFactor:1});
   const page=await ctx.newPage();await page.goto("http://127.0.0.1:"+server.address().port);
   const result=await page.evaluate(async()=>{
    const {crearPreviaPanel}=await import("/previa-panel.js");
    const {crearLectorValoresDiseno}=await import("/recursos-diseno-copia.mjs"),{mostrarLayoutCopia}=await import("/diseno-copia.mjs");
    const root=await navigator.storage.getDirectory(),ns="http://schemas.android.com/apk/res/android";
    const con='<manifest xmlns:android="'+ns+'"><uses-sdk android:targetSdkVersion="34"/><application android:supportsRtl="true"/></manifest>',sin=con.replace('android:supportsRtl="true"',"");
    const layout='<LinearLayout xmlns:android="'+ns+'" android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical" android:background="#ffffff" android:layoutDirection="rtl"><TextView android:layout_width="240dp" android:layout_height="64dp" android:paddingLeft="12dp" android:paddingRight="28dp" android:textAlignment="viewStart" android:textSize="16sp" android:textColor="#000000" android:text="Label"/></LinearLayout>';
    async function archivo(ruta,crear=false){
      const piezas=ruta.split("/").filter(Boolean);let dir=root;
      for(const parte of piezas.slice(0,-1))dir=await dir.getDirectoryHandle(parte,{create:crear});
      return dir.getFileHandle(piezas.at(-1),{create:crear});
    }
    async function guardar(ruta,s){const f=await archivo(ruta,true),w=await f.createWritable();await w.write(s);await w.close();}
    async function leer(ruta){return (await (await archivo(ruta)).getFile()).text();}
    const paths=["/proyecto/AndroidManifest.xml","/proyecto/res/layout/main.xml","/copia/AndroidManifest.xml","/copia/res/layout/main.xml"];
    await guardar(paths[0],con);await guardar(paths[1],layout);await guardar(paths[2],sin);await guardar(paths[3],layout);
    const estado={ruta:paths[1]};let borrador="";
    const host={arbol:async()=>({nodos:paths.slice(0,2).map(ruta=>({ruta}))}),
      texto:leer,bytes:async ruta=>new Uint8Array(await (await (await archivo(ruta)).getFile()).arrayBuffer())};
    const panel=crearPreviaPanel({hospedador:host,proyecto:"/proyecto",estadoPestana:estado,editor:{texto:()=>borrador||layout}});
    const legacy=document.querySelector("#previa-vivo-canvas"),copia=document.querySelector("#copia");
    const ink=c=>{
      const data=c.getContext("2d").getImageData(0,0,c.width,Math.round(64*c.height/640)).data;
      let izq=c.width,der=-1;
      for(let y=0;y<Math.round(64*c.height/640);y++)for(let x=0;x<c.width;x++){
        const i=(y*c.width+x)*4;if(data[i]<90&&data[i+1]<90&&data[i+2]<90){izq=Math.min(izq,x);der=Math.max(der,x);}
      }
      return {izq:Math.round(izq*360/c.width),der:Math.round(der*360/c.width)};
    };
    const manifest=paths[2],drafts=new Map();
    const lector=crearLectorValoresDiseno({entradas:[{rel:"AndroidManifest.xml",ruta:manifest}],leer,borrador:r=>drafts.get(r)});
    const paintCopy=async()=>{
      const carga=lector.obtener("res/layout/main.xml");const recursos=carga?await carga.promesa:{};
      const r=mostrarLayoutCopia(copia,layout,"res/layout/main.xml",recursos);
      if(!r.elementos.length)throw Error(r.mensaje);
      return {ink:ink(copia),nota:r.mensaje};
    };
    await panel.refrescarVivo();
    const original={ink:ink(legacy),soporte:panel.modeloVivo().soporteRTL};
    const copySin=await paintCopy();
    // Open an unsaved manifest in legacy; the same live layout must reflect it.
    estado.ruta=paths[0];borrador=sin;await panel.refrescarVivo();
    const legacyDraft={ink:ink(legacy),soporte:panel.modeloVivo().soporteRTL};
    // Copy has its own independent draft; no mutation of saved manifest.
    drafts.set(manifest,con);const copyDraft=await paintCopy();
    drafts.set(manifest,null);const copyConflict=await paintCopy();
    estado.ruta=paths[0];borrador="<manifest>";await panel.refrescarVivo();
    const legacyInvalid={ink:ink(legacy),desconocido:panel.modeloVivo().soporteRTLDesconocido,nota:document.querySelector("#previa-vivo-estado").textContent};
    return {original,copySin,legacyDraft,copyDraft,copyConflict,legacyInvalid,guardados:[await leer(paths[0]),await leer(paths[2])],con,sin};
   });
   console.log(JSON.stringify({touch,...result}));
   const right=b=>b.izq>140&&b.der>190,left=b=>b.izq<30&&b.der<75;
   if(baselineHost){
     assert.ok([result.original,result.copySin,result.legacyDraft,result.copyDraft,result.copyConflict,result.legacyInvalid].every(x=>right(x.ink)));
     assert.equal(result.original.soporte,undefined);
     assert.equal(result.legacyDraft.soporte,undefined);
     assert.doesNotMatch(result.copyConflict.nota,/RTL sin confirmar/);
     assert.deepEqual(result.guardados,[result.con,result.sin]);
     await ctx.close();continue;
   }
   assert.ok(right(result.original.ink));assert.equal(result.original.soporte,true);
   assert.ok(left(result.copySin.ink));assert.ok(left(result.legacyDraft.ink));assert.equal(result.legacyDraft.soporte,false);
   assert.ok(right(result.copyDraft.ink));assert.ok(left(result.copyConflict.ink));assert.match(result.copyConflict.nota,/RTL sin confirmar/);
   assert.ok(left(result.legacyInvalid.ink));assert.equal(result.legacyInvalid.desconocido,true);assert.match(result.legacyInvalid.nota,/RTL sin confirmar/);
   assert.deepEqual(result.guardados,[result.con,result.sin]);
   await ctx.close();
  }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
