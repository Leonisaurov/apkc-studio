const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const module=resolve(process.argv[2]||__dirname,"arbol-archivos-copia.mjs");
 const server=createServer(async(req,res)=>{
   if(req.url==="/")return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><ul id='tree'></ul>");
   if(req.url!=="/arbol-archivos-copia.mjs")return res.writeHead(404).end();
   res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(module));
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  for(const touch of process.env.APKC_PRUEBA_TACTIL?[true]:[false,true]){
   const ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});const p=await ctx.newPage();
   await p.goto("http://127.0.0.1:"+server.address().port);
   const stats=await p.evaluate(async()=>{
    const {montarArbolArchivos}=await import("/arbol-archivos-copia.mjs");const root=document.getElementById("tree");
    const files=Array.from({length:1000},(_,i)=>({rel:`archivo-${i}.txt`,ruta:`/fixture/archivo-${i}.txt`}));
    const routes=files.map(f=>f.ruta),opened=[];const tree=montarArbolArchivos(root,files,x=>opened.push(x));
    window.tree=tree;window.opened=opened;window.routes=routes;
    tree.actualizar(routes[0],[{ruta:routes[0],conflicto:false}],false);
    let calls=0;const mutations=[];const observer=new MutationObserver(ms=>mutations.push(...ms));observer.observe(root,{attributes:true,childList:true,subtree:true});
    const originals={setAttribute:Element.prototype.setAttribute,removeAttribute:Element.prototype.removeAttribute};
    for(const key of Object.keys(originals))Element.prototype[key]=function(...args){if(this.tagName==="BUTTON"&&root.contains(this))calls++;return Reflect.apply(originals[key],this,args);};
    for(let i=0;i<8;i++)tree.actualizar(routes[0],[{ruta:routes[0],conflicto:false}],false);
    mutations.push(...observer.takeRecords());const stable={calls,mutations:mutations.length};calls=0;mutations.length=0;
    tree.actualizar(routes[1],[{ruta:routes[0],conflicto:true}],false);mutations.push(...observer.takeRecords());const transition={calls,mutations:mutations.length};
    for(const key of Object.keys(originals))Element.prototype[key]=originals[key];observer.disconnect();
    const active=root.querySelector('[aria-current="true"]');
    const prior=root.querySelector('button[title="archivo-0.txt"]').textContent;
    tree.actualizar(routes[1],[],true);const blocked=root.querySelectorAll('button[aria-disabled="true"]').length;
    tree.actualizar(routes[1],[],false);const unblocked=root.querySelectorAll('button[aria-disabled="true"]').length;
    return {stable,transition,active:active.title,prior,blocked,unblocked,total:root.querySelectorAll("button").length};
   });
   console.log(JSON.stringify({touch,...stats}));
   assert.deepEqual(stats.stable,{calls:0,mutations:0});
   assert.ok(stats.transition.calls<=2&&stats.transition.mutations<=3,JSON.stringify(stats.transition));
   assert.equal(stats.active,"archivo-1.txt");assert.equal(stats.prior,"archivo-0.txt · Conflicto");assert.equal(stats.total,1000);assert.equal(stats.blocked,1000);assert.equal(stats.unblocked,0);
   const button=p.locator('button[title="archivo-2.txt"]');if(touch)await button.tap();else await button.click();
   assert.deepEqual(await p.evaluate(()=>window.opened),["/fixture/archivo-2.txt"]);
   await ctx.close();
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
