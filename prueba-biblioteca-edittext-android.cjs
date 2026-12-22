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
   await page.locator("#archivo-apk").setInputFiles({name:"edittext.apk",mimeType:"application/vnd.android.package-archive",buffer:await readFile(fixture)});
   await press(page.getByRole("button",{name:"Importar APK",exact:true}));
   await press(page.getByRole("button",{name:"Abrir Importada · edittext.apk"}));
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   const canvas=page.locator("#montaje-emulador canvas"),campo=page.locator(".apkc-campo-editable-compartido");
   async function tocar(text,boton){
     const xy=await(await page.waitForFunction(text=>pintado.get(text),text)).jsonValue();
     await canvas.scrollIntoViewIfNeeded();
     const b=await canvas.boundingBox(),x=b.x+b.width*xy[0],y=b.y+b.height*xy[1];
     if(movil&&!boton)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y,{button:boton||"left"});
   }
   const workers=await page.evaluate(()=>workersAndroid.length);
   await tocar("Edit here","right");assert.equal(await campo.isVisible(),false);
   await tocar("Edit here");
   await page.waitForFunction(()=>document.activeElement?.classList.contains("apkc-campo-editable-compartido"));
   assert.equal(await campo.inputValue(),"Edit here");
   const [i,j]=await campo.evaluate(e=>[e.selectionStart,e.selectionEnd]);
   assert(i===j&&i>0&&i<9,JSON.stringify({i,j,movil}));
   await page.keyboard.insertText("Q");const editado="Edit here".slice(0,i)+"Q"+"Edit here".slice(i);
   assert.equal(await campo.inputValue(),editado);
   await page.keyboard.press("Enter");
   await page.waitForFunction(()=>ordenesAndroid.some(o=>o.accion==="escribir"));
   await page.waitForFunction(()=>!document.querySelector(".apkc-campo-editable-compartido").readOnly);
   assert(await campo.isVisible());assert.equal(await campo.inputValue(),editado);
   assert(await campo.evaluate(e=>document.activeElement===e));
   const primerEnvio=await page.evaluate(()=>ordenesAndroid.find(o=>o.accion==="escribir"));
   // A replay of the previous field revision, after its real edit completed,
   // cannot send another guest write. This is our inert local fixture only.
   await page.evaluate(m=>workersAndroid.at(-1).postMessage({...m,id:900001}),primerEnvio);
   await page.waitForFunction(()=>respuestasAndroid.some(r=>r.id===900001&&r.ok===false&&r.motivo==="campo-obsoleto"));
   // IME Enter is not a confirmation while composing; only compositionend
   // places the committed value in the pending buffer.
   await campo.dispatchEvent("compositionstart");
   await page.keyboard.press("End");await page.keyboard.insertText("Z");
   await campo.dispatchEvent("keydown",{key:"Enter",isComposing:true,keyCode:229});
   assert.equal(await page.evaluate(()=>ordenesAndroid.filter(o=>o.accion==="escribir").length),2); // includes rejected replay
   await campo.dispatchEvent("compositionend");
   await tocar("SEARCH");
   await page.waitForFunction(v=>[...pintado.keys()].some(s=>s.toUpperCase()===("RECEIVED "+v).toUpperCase()),editado+"Z");
   assert.equal(await campo.isVisible(),false);
   const finales=await page.evaluate(()=>ordenesAndroid.filter(o=>o.id!==900001).map(o=>[o.accion,o.texto??null]));
   assert.deepEqual(finales,[["escribir",editado],["escribir",editado+"Z"],["pulsar",null]]);
   const negativas=await page.evaluate(()=>{
     const vigente=respuestasAndroid.filter(r=>r.ok&&r.revisionCampo).at(-1).revisionCampo;
     const base=ordenesAndroid.find(o=>o.accion==="escribir"),boton=ordenesAndroid.find(o=>o.accion==="pulsar");
     const w=workersAndroid.at(-1);
     w.postMessage({...base,id:900002,revisionCampo:vigente,vista:boton.vista,campoTipo:"Button",texto:"no"});
     w.postMessage({...base,id:900003,revisionCampo:vigente,esperado:"valor obsoleto",texto:"no"});
     w.postMessage({...base,id:900004,revisionCampo:vigente,lease:{...base.lease,instancia:base.lease.instancia+1},texto:"no"});
     return [900002,900003,900004];
   });
   await page.waitForFunction(ids=>ids.every(id=>respuestasAndroid.some(r=>r.id===id)),negativas);
   assert.deepEqual(await page.evaluate(ids=>ids.map(id=>respuestasAndroid.find(r=>r.id===id).motivo),negativas),
     ["campo-obsoleto","campo-obsoleto","sesion-obsoleta"]);
   // Escape only discards an unconfirmed draft, keeping the previous guest value.
   await tocar(editado+"Z");await page.waitForFunction(()=>document.activeElement?.classList.contains("apkc-campo-editable-compartido"));
   assert.equal(await campo.inputValue(),editado+"Z");
   await page.keyboard.press("Control+a");await page.keyboard.insertText("discard");
   await page.keyboard.press("Escape");assert.equal(await campo.isVisible(),false);
   await tocar(editado+"Z");await page.waitForFunction(()=>document.activeElement?.classList.contains("apkc-campo-editable-compartido"));
   assert.equal(await campo.inputValue(),editado+"Z");
   if(process.env.APKC_VERIFICAR_MARCO){
     await page.keyboard.press("Control+a");await page.keyboard.insertText("Marco guardado");
     const tocarBoton=page.getByRole("button",{name:"Girar marco",exact:true});
     if(movil)await tocarBoton.tap();else await tocarBoton.click();
     await page.waitForFunction(()=>{const m=document.querySelector("#montaje-emulador .apkc-marco-visual").getBoundingClientRect();return m.width>m.height;});
     if(await campo.isVisible())await page.keyboard.press("Enter");
     await page.waitForFunction(()=>[...pintado.keys()].some(k=>k==="Marco guardado"));
     if(!await campo.isVisible())await tocar("Marco guardado");
     await page.waitForFunction(()=>document.activeElement?.classList.contains("apkc-campo-editable-compartido"));
     assert.equal(await campo.inputValue(),"Marco guardado");
   }
   assert.equal(await page.evaluate(()=>workersAndroid.length),workers);
   assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
   console.log("PASS A6.1 saved-library EditText real guest caret, Enter, IME, ordered click, Escape, stale write rejection",movil);
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
