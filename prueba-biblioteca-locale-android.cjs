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
       postMessage(m,...a){
         if(m?.tipo==="android-sesion-orden"||m?.tipo==="android-sesion-abrir")ordenesAndroid.push(structuredClone(m));
         if(m?.tipo==="android-sesion-abrir"&&!this.invalidLocaleTest){
           this.invalidLocaleTest=true;
           super.postMessage({...m,id:900300,locale:"fr-CA"});
         }
         return super.postMessage(m,...a);
       }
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
   await page.locator("#archivo-apk").setInputFiles({name:"locale.apk",mimeType:"application/vnd.android.package-archive",buffer:await readFile(fixture)});
   await press(page.getByRole("button",{name:"Importar APK",exact:true}));
   await press(page.getByRole("button",{name:"Abrir Importada · locale.apk"}));
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   const canvas=page.locator("#montaje-emulador canvas");
   async function tocar(text,boton){
     const xy=await(await page.waitForFunction(text=>[...pintado.entries()].find(([k])=>k.toUpperCase()===text.toUpperCase())?.[1],text)).jsonValue();
     await canvas.scrollIntoViewIfNeeded();
     const b=await canvas.boundingBox(),x=b.x+b.width*xy[0],y=b.y+b.height*xy[1];
     if(movil&&!boton)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y,{button:boton||"left"});
   }
   const wait=(text)=>page.waitForFunction(text=>[...pintado.keys()].some(k=>k.toUpperCase()===text.toUpperCase()),text);
   const scope=page.locator("#montaje-emulador"),locale=scope.getByRole("combobox",{name:"Idioma de la app",exact:true});
   const reiniciar=scope.getByRole("button",{name:"Reiniciar Android",exact:true});
   await wait("Hello!");assert.equal(await locale.inputValue(),"");
   await page.waitForFunction(()=>respuestasAndroid.some(r=>r.id===900300&&r.ok===false&&r.motivo==="apertura-invalida"));
   const host=await page.evaluate(()=>[document.documentElement.lang,navigator.language]);
   await locale.selectOption("es");assert(await page.evaluate(()=>pintado.has("Hello!")));
   await press(reiniciar);await wait("Hola!");
   await tocar("PULSAR");await wait("Pulsos: 1");assert(await page.evaluate(()=>pintado.has("Hola!")));
   await locale.selectOption("es-MX");assert(await page.evaluate(()=>pintado.has("Hola!")));
   await press(reiniciar);await wait("Hola MX!");
   await tocar("PULSAR");await wait("Pulsos: 1");assert(await page.evaluate(()=>pintado.has("Hola MX!")));
   await locale.selectOption("");await press(reiniciar);await wait("Hello!");
   assert.deepEqual(await page.evaluate(()=>ordenesAndroid.filter(o=>o.tipo==="android-sesion-abrir").map(o=>o.locale)),["","es","es-MX",""]);
   const locales=await page.evaluate(()=>respuestasAndroid.filter(r=>r.ok&&r.codigo===0&&r.lease)
     .map(r=>JSON.parse(r.consola.split("\n").find(l=>l.startsWith("{"))).configuracion.locale));
   assert.deepEqual(locales,["default","es","es-MX","default"]);
   const ids=await page.evaluate(()=>{
     const w=workersAndroid.at(-1),ultimo=ordenesAndroid.filter(o=>o.tipo==="android-sesion-abrir").at(-1);
     w.postMessage({...ultimo,id:900301,locale:"es-MX"});
     const lease=respuestasAndroid.filter(r=>r.lease).at(-1).lease;
     w.postMessage({tipo:"android-sesion-orden",id:900302,lease,accion:"locale",locale:"es-MX"});
     return [900301,900302];
   });
   await page.waitForFunction(ids=>ids.every(id=>respuestasAndroid.some(r=>r.id===id)),ids);
   assert.deepEqual(await page.evaluate(ids=>ids.map(id=>respuestasAndroid.find(r=>r.id===id).motivo),ids),["sesion-ocupada","orden-invalida"]);
   assert.deepEqual(await page.evaluate(()=>[document.documentElement.lang,navigator.language]),host);
   assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
   console.log("Saved Studio locale: base/es/es-MX, callback, session reset, refused live locale; touch="+movil);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
