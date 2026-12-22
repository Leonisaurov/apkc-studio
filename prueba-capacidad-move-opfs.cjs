// Capacidad de la API de archivos del navegador, no código de renombre.
// Contexto vacío, dos páginas locales, archivos creados por el fixture.
// Nunca carga el proyecto, DocumentStore, ni datos del usuario.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {chromium}=require("playwright");
(async()=>{
 const server=createServer((req,res)=>res.writeHead(200,{"Content-Type":"text/html","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end("<!doctype html><title>Capacidad OPFS</title>"));
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 let browser;
 try {
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL;
   const ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port;
   const externas=[];await ctx.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
   const a=await ctx.newPage(),b=await ctx.newPage();
   for(const p of [a,b]){
     await p.goto(url);
     await p.evaluate(async()=>{
       window.parentDir=await (await navigator.storage.getDirectory()).getDirectoryHandle("capacidad-move-fixture",{create:true});
       window.writeFile=async(n,t)=>{const h=await parentDir.getFileHandle(n,{create:true}),w=await h.createWritable();await w.write(t);await w.close();return h;};
       window.readFile=async n=>{try{return await (await (await parentDir.getFileHandle(n)).getFile()).text();}catch(e){if(e.name==="NotFoundError")return null;throw e;}};
       window.attempt=async(h,n)=>{try{await h.move(n);return "ok";}catch(e){return e.name;}};
     });
   }
   const capability=await a.evaluate(async()=>typeof (await writeFile("prueba","fixture")).move);
   if(capability!=="function"){console.log(JSON.stringify({touch,capability,decision:"not-supported"}));return;}
   const source="source fixture",foreign="foreign fixture";
   const records={touch,capability,chrome:browser.version()};
   await a.evaluate(async text=>window.handle=await writeFile("origin",text),source);
   assert.equal(await a.evaluate(()=>readFile("dest")),null);
   records.absent=await a.evaluate(()=>attempt(handle,"dest"));
   records.afterAbsent=await b.evaluate(async()=>[await readFile("origin"),await readFile("dest")]);
   if(records.absent==="ok"){
     assert.deepEqual(records.afterAbsent,[null,source]);
     records.handleIdentity=await a.evaluate(async()=>handle.isSameEntry(await parentDir.getFileHandle("dest")));
     records.handleName=await a.evaluate(()=>handle.name);
   }
   for(const [suffix,value] of [["different",foreign],["identical",source]]){
     const origin="origin-"+suffix,dest="dest-"+suffix;
     await a.evaluate(async({origin,source})=>window.sourceHandle=await writeFile(origin,source),{origin,source});
     // First window confirms absence while holding a cooperative lock.
     await a.evaluate(async dest=>{
       window.ready=false;window.releaseMove=null;
       window.task=navigator.locks.request("fixture-UUID",async()=>{
         if(await readFile(dest)!==null)throw Error("unexpected fixture destination");
         window.ready=true;
         await new Promise(r=>window.releaseMove=r);
         return attempt(sourceHandle,dest);
       });
     },dest);
     await a.waitForFunction(()=>window.ready);
     // Same origin but not a cooperating application client; writes only
     // its synthetic fixture. This cannot happen with compliant clients.
     await b.evaluate(async({dest,value})=>window.destHandle=await writeFile(dest,value),{dest,value});
     assert.equal(await b.evaluate(d=>readFile(d),dest),value);
     const before=await b.evaluate(()=>destHandle.name);assert.equal(before,dest);
     await a.evaluate(()=>releaseMove());
     const result=await a.evaluate(()=>task);
     const after=await b.evaluate(async({origin,dest})=>[await readFile(origin),await readFile(dest)],{origin,dest});
     records[suffix]={result,after};
     if(result==="ok"){
       assert.deepEqual(after,[null,source]);
       records[suffix].destinationHandleStillResolves=await b.evaluate(async d=>destHandle.isSameEntry(await parentDir.getFileHandle(d)),dest);
     }else assert.deepEqual(after,[source,value],"partial mutation on rejected move");
   }
   // Reopen a third page after closing the mover. Names/content are observable,
   // but do not confer proof of ownership of the entry after closure.
   await a.close();
   const c=await ctx.newPage();await c.goto(url);
   records.afterClose=await c.evaluate(async()=>{
     const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle("capacidad-move-fixture");
     const out={};for await(const [name,h] of dir.entries())out[name]=await (await h.getFile()).text();
     return out;
   });
   assert.equal(records.afterClose.prueba,"fixture");
   assert.deepEqual(externas,[]);
   records.decision=records.different.result==="ok"||records.identical.result==="ok"?"no exclusive move":"collision rejected on tested browser; exclusivity not guaranteed";
   console.log(JSON.stringify(records,null,2));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
