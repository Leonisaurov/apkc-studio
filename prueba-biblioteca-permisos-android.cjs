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
         if(data?.tipo==="android-sesion-v1"||data?.id===900207)respuestasAndroid.push(data);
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
   await page.getByText("No hay APK verificadas.",{exact:true}).waitFor().catch(async e=>{console.error(await page.locator("body").innerText(),errores,externas);throw e;});
   const press=loc=>movil?loc.tap():loc.click();
   await page.locator("#archivo-apk").setInputFiles({name:"simulated-permission.apk",mimeType:"application/vnd.android.package-archive",buffer:await readFile(fixture)});
   await press(page.getByRole("button",{name:"Importar APK",exact:true}));
   await press(page.getByRole("button",{name:"Abrir Importada · simulated-permission.apk"}));
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   const canvas=page.locator("#montaje-emulador canvas");
   async function tocar(text,boton){
     const xy=await(await page.waitForFunction(text=>[...pintado.entries()].find(([k])=>k.toUpperCase()===text.toUpperCase())?.[1],text)).jsonValue();
     await canvas.scrollIntoViewIfNeeded();
     const b=await canvas.boundingBox(),x=b.x+b.width*xy[0],y=b.y+b.height*xy[1];
     if(movil&&!boton)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y,{button:boton||"left"});
   }
   const wait=(text)=>page.waitForFunction(text=>[...pintado.keys()].some(k=>k.toUpperCase()===text.toUpperCase()),text);
   const scope=page.locator("#montaje-emulador");
   const control=scope.getByRole("button",{name:"Permisos de la app",exact:true});
   const dialogo=scope.getByRole("dialog",{name:"Permisos simulados",exact:true});
   const cerrar=dialogo.getByRole("button",{name:"Cerrar",exact:true});
   const lectura="android.permission.READ_EXTERNAL_STORAGE";
   const conceder=dialogo.getByRole("button",{name:"Conceder "+lectura,exact:true});
   const revocar=dialogo.getByRole("button",{name:"Revocar "+lectura,exact:true});
   const abrir=async()=>{
     await press(control);await dialogo.waitFor();
     assert(await dialogo.getByText("com.hola.navega",{exact:true}).isVisible());
     assert(await dialogo.getByText("android.permission.CAMERA",{exact:true}).isVisible());
     assert.equal(await dialogo.getByRole("button",{name:"Conceder android.permission.CAMERA"}).count(),0);
   };
   const pedir=async(texto)=>{await wait("PEDIR");await tocar("PEDIR");await wait(texto);};
   await pedir("Petición 1: -1/-1 PM -1/-1/-1");await abrir();
   await conceder.evaluate(b=>b.click());assert.equal(await page.evaluate(()=>ordenesAndroid.filter(o=>o.accion==="permiso-virtual").length),0);
   await press(conceder);await revocar.waitFor();await press(cerrar);
   const primera=await page.evaluate(()=>ordenesAndroid.find(o=>o.accion==="permiso-virtual"));
   assert.equal(primera.nombre,lectura);assert.equal(primera.conceder,true);assert.equal(primera.esperado,false);
   await pedir("Petición 2: 0/-1 PM 0/-1/-1");
   const ids=await page.evaluate(m=>{
     const w=workersAndroid.at(-1),revisionCampo=respuestasAndroid.filter(r=>r.ok&&r.revisionCampo).at(-1).revisionCampo;
     w.postMessage({...m,id:900201});
     w.postMessage({...m,id:900202,revisionCampo,paquete:"com.otra"});
     w.postMessage({...m,id:900203,revisionCampo,nombre:"android.permission.CAMERA"});
     w.postMessage({...m,id:900204,revisionCampo,esperado:false,conceder:true});
     w.postMessage({...m,id:900205,revisionCampo,esperado:true,conceder:"false"});
     w.postMessage({...m,id:900206,revisionCampo,esperado:true,conceder:false,lease:{...m.lease,instancia:m.lease.instancia+1}});
     w.postMessage({id:900207,tipo:"ejecutar",argv:["preview","--sesion",m.lease.sesion,"--permiso-virtual",m.paquete+":"+m.nombre+"=0"]});
     w.postMessage({...m,id:900208,revisionCampo,accion:"permisos",esperado:true,conceder:false});
     w.postMessage({...m,id:900209,revisionCampo,nombre:"android.permission.WRITE_EXTERNAL_STORAGE"});
     return [900201,900202,900203,900204,900205,900206,900207,900208,900209];
   },primera);
   await page.waitForFunction(ids=>ids.every(id=>respuestasAndroid.some(r=>r.id===id)),ids);
   assert.deepEqual(await page.evaluate(ids=>ids.map(id=>respuestasAndroid.find(r=>r.id===id).motivo),ids),
     ["permiso-obsoleto","permiso-obsoleto","permiso-obsoleto","permiso-obsoleto","permiso-obsoleto","sesion-obsoleta","sesion-guardada","orden-invalida","permiso-obsoleto"]);
   await abrir();await press(revocar);await conceder.waitFor();await press(cerrar);
   await pedir("Petición 3: -1/-1 PM -1/-1/-1");
   await abrir();await press(conceder);await revocar.waitFor();await press(cerrar);
   await press(scope.getByRole("button",{name:"Reiniciar Android",exact:true}));
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   await pedir("Petición 1: -1/-1 PM -1/-1/-1");
   await abrir();await conceder.waitFor();await press(cerrar);
   const permisos=await page.evaluate(()=>ordenesAndroid.filter(o=>o.accion==="permiso-virtual"&&o.id<900000));
   assert.deepEqual(permisos.map(o=>[o.nombre,o.conceder,o.esperado]),[[lectura,true,false],[lectura,false,true],[lectura,true,false]]);
   assert(permisos.every(o=>o.lease.sesion===primera.lease.sesion));
   const ult=await page.evaluate(()=>ordenesAndroid.filter(o=>o.accion==="pulsar").at(-1).lease);
   assert.notEqual(ult.sesion,primera.lease.sesion);
   await press(scope.getByRole("button",{name:"Cerrar Android",exact:true}));
   await page.getByText("Android cerrado",{exact:true}).waitFor();assert(await control.isDisabled());assert.equal(await dialogo.isVisible(),false);
   assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
   console.log("Permisos virtuales: conceder/revocar en vivo, declaración, stale/lease/genérico, reinicio denegado; touch="+movil);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
