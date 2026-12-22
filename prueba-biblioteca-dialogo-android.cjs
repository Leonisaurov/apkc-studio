const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const [dist,fixture]=await Promise.all(process.argv.slice(2).map(p=>realpath(p)));
 const prefix="/apkc-studio/",mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const server=createServer(async(req,res)=>{
   const path=new URL(req.url,"http://localhost").pathname,f=resolve(dist,path.slice(prefix.length)||"index.html");
   if(!path.startsWith(prefix)||!f.startsWith(dist+sep))return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{"Content-Type":mime[extname(f)]||"application/octet-stream","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(bytes);}
   catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const movil=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(movil?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port+prefix,externas=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   const page=await ctx.newPage(),errores=[];page.on("pageerror",e=>errores.push(e.message));
   await page.addInitScript(()=>{
     window.respuestasAndroid=[];window.ordenesAndroid=[];window.workersAndroid=[];
     const Real=window.Worker;
     window.Worker=class extends Real{
       constructor(...args){super(...args);workersAndroid.push(this);this.addEventListener("message",({data})=>{
         if(data?.tipo==="android-sesion-v1")respuestasAndroid.push(data);
       });}
       postMessage(m,...a){if(m?.tipo==="android-sesion-orden")ordenesAndroid.push(structuredClone(m));return super.postMessage(m,...a);}
     };
     window.pintado=new Map();
     const proto=CanvasRenderingContext2D.prototype,fill=proto.fillText,clear=proto.clearRect;
     const esPantalla=c=>c.closest("#montaje-emulador");
     proto.clearRect=function(...a){if(esPantalla(this.canvas))pintado.clear();return clear.apply(this,a);};
     proto.fillText=function(text,x,y,...a){
       if(esPantalla(this.canvas)){
         const t=this.getTransform(),m=this.measureText(String(text));
         if(this.textAlign==="left"||this.textAlign==="start")x+=m.width/2;
         y+=(m.actualBoundingBoxDescent-m.actualBoundingBoxAscent)/2;
         pintado.set(String(text),[(t.a*x+t.c*y+t.e)/this.canvas.width,(t.b*x+t.d*y+t.f)/this.canvas.height]);
       }
       return fill.call(this,text,x,y,...a);
     };
   });
   await page.goto(url);await page.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
   await ctx.setOffline(true);
   await page.goto(url+"biblioteca-apks-copia.html");
   await page.getByText("No hay APK verificadas.",{exact:true}).waitFor();
   const press=loc=>movil?loc.tap():loc.click();
   await page.locator("#archivo-apk").setInputFiles({name:"dialog.apk",mimeType:"application/vnd.android.package-archive",buffer:await readFile(fixture)});
   await press(page.getByRole("button",{name:"Importar APK",exact:true}));
   await press(page.getByRole("button",{name:"Abrir Importada · dialog.apk"}));
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   const canvas=page.locator("#montaje-emulador canvas");
   async function tocar(text,boton){
     const xy=await(await page.waitForFunction(text=>[...pintado.entries()].find(([k])=>k.toUpperCase()===text.toUpperCase())?.[1],text)).jsonValue();
     await canvas.scrollIntoViewIfNeeded();
     const b=await canvas.boundingBox(),x=b.x+b.width*xy[0],y=b.y+b.height*xy[1];
     if(movil&&!boton)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y,{button:boton||"left"});
   }
   const wait=(text)=>page.waitForFunction(text=>[...pintado.keys()].some(k=>k.toUpperCase()===text.toUpperCase()),text);
   const fondo=async()=>{
     await canvas.scrollIntoViewIfNeeded();const b=await canvas.boundingBox(),x=b.x+b.width*.5,y=b.y+b.height*.8;
     if(movil)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
   };
   await wait("Pulsar");await tocar("PULSAR");await wait("Confirmar");
   if(process.env.APKC_VERIFICAR_MARCO){
     const n=await page.evaluate(()=>ordenesAndroid.length);
     await press(page.getByRole("button",{name:"Girar marco",exact:true}));
     await page.waitForFunction(()=>{const m=document.querySelector("#montaje-emulador .apkc-marco-visual").getBoundingClientRect();return m.width>m.height;});
     await wait("Confirmar");assert.equal(await page.evaluate(()=>ordenesAndroid.length),n);
   }
   await fondo();await wait("FUERA");
   const dismiss=await page.evaluate(()=>ordenesAndroid.find(o=>o.accion==="dialogo"));
   assert.match(dismiss.vista,/^dialogo\/afuera-/);
   await tocar("PULSAR");await wait("Confirmar");
   await fondo();await tocar("PULSAR");
   assert(await page.evaluate(()=>pintado.has("Confirmar")));
   assert.equal(await page.evaluate(()=>ordenesAndroid.filter(o=>o.accion==="dialogo").length),1);
   assert.equal(await page.evaluate(()=>ordenesAndroid.filter(o=>o.accion==="pulsar").length),2);
   const ids=await page.evaluate(m=>{
     const w=workersAndroid.at(-1);
     const revisionCampo=respuestasAndroid.filter(r=>r.ok&&r.revisionCampo).at(-1).revisionCampo;
     w.postMessage({...m,id:900101});
     w.postMessage({...m,id:900102,revisionCampo});
     w.postMessage({...m,id:900103,revisionCampo,vista:"dialogo/positivo",paquete:"invalid"});
     w.postMessage({...m,id:900104,revisionCampo,vista:"dialogo/positivo",lease:{...m.lease,instancia:m.lease.instancia+1}});
     w.postMessage({...m,id:900105,revisionCampo,accion:"pulsar",vista:"id/pulsar"});
     w.postMessage({...m,id:900106,revisionCampo,accion:"pulsar",vista:"dialogo/positivo"});
     return [900101,900102,900103,900104,900105,900106];
   },dismiss);
   await page.waitForFunction(ids=>ids.every(id=>respuestasAndroid.some(r=>r.id===id)),ids);
   assert.deepEqual(await page.evaluate(ids=>ids.map(id=>respuestasAndroid.find(r=>r.id===id).motivo),ids),["dialogo-obsoleto","dialogo-obsoleto","dialogo-obsoleto","sesion-obsoleta","orden-invalida","orden-invalida"]);
   await tocar("Aceptar");await wait("POSITIVO");
   await tocar("PULSAR");await wait("Confirmar");await tocar("Cancelar");await wait("NEGATIVO");
   assert.deepEqual(await page.evaluate(()=>ordenesAndroid.filter(o=>o.accion==="dialogo"&&o.id<900000).map(o=>o.vista.replace(/afuera-\d+/,"afuera"))),["dialogo/afuera","dialogo/positivo","dialogo/negativo"]);
   assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
   console.log("Modal: dismiss, denied outside, stale and noncancelable, positive/negative; touch="+movil);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
