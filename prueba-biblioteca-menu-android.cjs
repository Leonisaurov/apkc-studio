const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const [dist,menu,plain]=await Promise.all(process.argv.slice(2).map(p=>realpath(p)));
 const prefijo="/apkc-studio/",mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const server=createServer(async(req,res)=>{
   const path=new URL(req.url,"http://localhost").pathname, f=resolve(dist,path.slice(prefijo.length)||"index.html");
   if(!path.startsWith(prefijo)||!f.startsWith(dist+sep))return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{"Content-Type":mime[extname(f)]||"application/octet-stream","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end(bytes);}
   catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const movil=!!process.env.APKC_PRUEBA_TACTIL;
   const ctx=await browser.newContext(movil?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port+prefijo;
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
   const page=await ctx.newPage(),errores=[];page.on("pageerror",e=>errores.push(e.message));
   await page.addInitScript(()=>{
     window.respuestasAndroid=[];window.ordenesAndroid=[];window.workersAndroid=0;
     const WorkerReal=window.Worker;
     window.Worker=class extends WorkerReal{
       constructor(...args){super(...args);workersAndroid++;this.addEventListener("message",({data})=>{
         if(data?.tipo==="android-sesion-v1")respuestasAndroid.push(data);
       });}
       postMessage(m,...a){if(m?.tipo==="android-sesion-orden")ordenesAndroid.push({accion:m.accion,vista:m.vista});return super.postMessage(m,...a);}
     };
   });
   await page.goto(url);await page.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
   await ctx.setOffline(true);
   await page.goto(url+"biblioteca-apks-copia.html");await page.getByText("No hay APK verificadas.",{exact:true}).waitFor();
   const press=loc=>movil?loc.tap():loc.click();
   const importar=async(p,n)=>{
     await page.locator("#archivo-apk").setInputFiles({name:n,mimeType:"application/vnd.android.package-archive",buffer:await readFile(p)});
     await press(page.getByRole("button",{name:"Importar APK",exact:true}));
     await page.getByRole("button",{name:"Abrir Importada · "+n}).waitFor();
   };
   await importar(menu,"menu.apk");await importar(plain,"plain.apk");
   await press(page.getByRole("button",{name:"Abrir Importada · menu.apk"}));
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   const menuBoton=page.getByRole("button",{name:"Menú Android",exact:true}),grupo=page.getByRole("group",{name:"Opciones de la aplicación"});
   const workers=await page.evaluate(()=>workersAndroid);
   await press(menuBoton);
   const item=grupo.getByRole("button",{name:"Guest action 0",exact:true});
   await item.waitFor();assert.equal(await grupo.getByRole("button",{name:"Hidden guest item"}).count(),0);
   assert.equal(await grupo.getByRole("button",{name:"Disabled guest item"}).isDisabled(),true);
   await press(item);
   await page.waitForFunction(()=>respuestasAndroid.some(r=>/MENU_OK 0/.test(r.consola||"")));
   await grupo.waitFor({state:"hidden"});
   assert.equal(await page.evaluate(()=>workersAndroid),workers);
   const fullscreen=page.getByRole("button",{name:"Pantalla completa",exact:true});
   await press(fullscreen);const salir=page.getByRole("button",{name:"Salir de pantalla completa",exact:true});await salir.waitFor();
   await press(salir);await fullscreen.waitFor();
   assert.equal(await page.evaluate(()=>workersAndroid),workers);
   await press(page.getByRole("button",{name:"Reiniciar Android",exact:true}));
   await page.waitForFunction(n=>workersAndroid>n,workers);
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   await press(menuBoton);await item.waitFor();
   await press(menuBoton);await grupo.waitFor({state:"hidden"});
   await press(page.getByRole("button",{name:"Biblioteca",exact:true}));await press(page.getByRole("button",{name:"Abrir Importada · plain.apk"}));
   await page.getByText("Android en ejecución",{exact:true}).waitFor();
   await press(menuBoton);
   await page.getByText("La app no publicó un menú de opciones.",{exact:true}).waitFor();
   await grupo.waitFor({state:"hidden"});
   const items=await page.evaluate(()=>ordenesAndroid.filter(o=>o.accion==="menu-item"));
   assert.deepEqual(items,[{accion:"menu-item",vista:"menu/1"}]);
   assert.deepEqual(errores,[]);
   console.log("PASS: biblioteca Android menú real, item visible, Back, reinicio exacto, fullscreen y app sin menú sin recargar Worker");
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
