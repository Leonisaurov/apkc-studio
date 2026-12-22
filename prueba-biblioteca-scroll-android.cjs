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
   await page.locator("#archivo-apk").setInputFiles({name:"list.apk",mimeType:"application/vnd.android.package-archive",buffer:await readFile(fixture)});
   await press(page.getByRole("button",{name:"Importar APK",exact:true}));
   await press(page.getByRole("button",{name:"Abrir Importada · list.apk"}));
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   const canvas=page.locator("#montaje-emulador canvas");
   await canvas.scrollIntoViewIfNeeded();
   const offset=()=>canvas.evaluate(c=>c.__espacio?.desplazamiento);
   const pulsos=()=>page.evaluate(()=>ordenesAndroid.filter(o=>o.accion==="pulsar-fila").map(o=>o.vista));
   const row=()=>page.evaluate(()=>[...pintado.entries()].map(([name,xy])=>[name.match(/^Fila (\d+):/i)?.[1],xy]).filter(([i,[x,y]])=>i!==undefined&&x>0&&x<1&&y>.15&&y<.75).sort((a,b)=>a[1][1]-b[1][1])[0]);
   await page.waitForFunction(()=>[...pintado.keys()].some(k=>/^Fila 0:/i.test(k)));
   assert.equal(await offset(),0);
   const inicio=await row();assert(inicio);
   const bounds=await canvas.boundingBox();
   async function drag(delta){
     const b=await canvas.boundingBox(),x=b.x+b.width*.5,y=b.y+b.height*.75;
     if(movil){
       const cdp=await ctx.newCDPSession(page),send=(type,yy)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x,y:yy}]});
       await send("touchStart",y);await send("touchMove",y-delta/2);await send("touchMove",y-delta);await send("touchEnd");
       await cdp.detach();
     }else{
       await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x,y-delta,{steps:6});await page.mouse.up();
     }
   }
   await drag(bounds.height*.55);
   await page.waitForFunction(()=>document.querySelector("#montaje-emulador canvas").__espacio?.desplazamiento>0);
   const after=await offset();assert(after>0);
   assert.deepEqual(await pulsos(),[]);
   if(!movil){
     await page.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.5);
     await page.mouse.wheel(0,bounds.height*.3);
     await page.waitForFunction(prev=>document.querySelector("#montaje-emulador canvas").__espacio?.desplazamiento>prev,after);
   }
   if(process.env.APKC_VERIFICAR_MARCO){
     const antes=await offset(),ordenes=await page.evaluate(()=>ordenesAndroid.length);
     const marco=page.locator("#montaje-emulador .apkc-marco-visual");
     const proporcion=async()=>{
       const b=await canvas.boundingBox(),m=await marco.boundingBox();
       assert(b&&m&&b.width>0&&b.height>0);
       assert(Math.abs(b.width/b.height-360/640)<.004,{b,m});
       assert(b.width<=m.width+.15&&b.height<=m.height+.15);
       return m;
     };
     await press(page.getByRole("button",{name:"Girar marco",exact:true}));
     await page.waitForFunction(()=>{const m=document.querySelector("#montaje-emulador .apkc-marco-visual").getBoundingClientRect();return m.width>m.height;});
     assert((await proporcion()).width>(await proporcion()).height);
     assert.equal(await offset(),antes);
     await page.getByLabel("Tamaño del marco",{exact:true}).selectOption("personalizado");
     const controles=page.locator("#montaje-emulador .apkc-controles-marco");
     await controles.getByLabel("Ancho",{exact:true}).fill("600");
     await controles.getByLabel("Alto",{exact:true}).fill("960");
     await press(controles.getByRole("button",{name:"Aplicar",exact:true}));
     await page.waitForFunction(()=>{const m=document.querySelector("#montaje-emulador .apkc-marco-visual").getBoundingClientRect();return Math.abs(m.width/m.height-600/960)<.004;});
     for(const width of [320,360,600]){
       await page.setViewportSize({width,height:900});
       await page.waitForFunction(w=>{const c=document.querySelector("#montaje-emulador canvas"),m=c.parentElement.getBoundingClientRect(),b=c.getBoundingClientRect();return m.width<=w&&Math.abs(m.width/m.height-600/960)<.004&&b.width<=m.width+.15&&b.height<=m.height+.15;},width);
       const m=await proporcion();assert(m.width<=width);
       assert.equal(await offset(),antes);
     }
     assert.equal(await page.evaluate(()=>ordenesAndroid.length),ordenes,"frame must not dispatch guest operations");
     await canvas.scrollIntoViewIfNeeded();
   }
   const antes=await offset(),visible=await row();
   assert(visible&&Number(visible[0])>Number(inicio[0]),JSON.stringify({inicio,visible,antes}));
   const b=await canvas.boundingBox(),x=b.x+b.width*visible[1][0],y=b.y+b.height*visible[1][1];
   if(movil)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
   await page.waitForFunction(i=>ordenesAndroid.some(o=>o.accion==="pulsar-fila"&&o.vista==="id/lista:"+i),visible[0]);
   await page.waitForFunction(i=>[...pintado.keys()].some(k=>k==="Elegido "+i),visible[0]);
   assert.deepEqual(await pulsos(),["id/lista:"+visible[0]]);
   assert.equal(await offset(),antes,"ordinary guest model update keeps offset");
   const ids=await page.evaluate(()=>{
     const cmd=ordenesAndroid.find(o=>o.accion==="pulsar-fila"),w=workersAndroid.at(-1);
     const revisionCampo=respuestasAndroid.filter(r=>r.ok&&r.revisionCampo).at(-1).revisionCampo;
     w.postMessage({...cmd,id:900101});
     w.postMessage({...cmd,id:900102,revisionCampo,vista:"id/lista:24"});
     w.postMessage({...cmd,id:900103,revisionCampo,lease:{...cmd.lease,instancia:cmd.lease.instancia+1}});
     w.postMessage({...cmd,id:900104,revisionCampo,accion:"pulsar"});
     return [900101,900102,900103,900104];
   });
   await page.waitForFunction(ids=>ids.every(id=>respuestasAndroid.some(r=>r.id===id)),ids);
   assert.deepEqual(await page.evaluate(ids=>ids.map(id=>respuestasAndroid.find(r=>r.id===id).motivo),ids),
     ["fila-obsoleta","fila-obsoleta","sesion-obsoleta","orden-invalida"]);
   await press(page.getByRole("button",{name:"Reiniciar Android"}));
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   await page.waitForFunction(()=>document.querySelector("#montaje-emulador canvas").__espacio?.desplazamiento===0);
   assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
   console.log("Saved library: real BaseAdapter rows, drag, wheel on desktop, tap after scroll, preserve/restart; touch="+movil+" row="+visible[0]+" offset="+antes);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
