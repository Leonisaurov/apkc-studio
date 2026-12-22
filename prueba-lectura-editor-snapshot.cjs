const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const sha=b=>createHash("sha256").update(b).digest("hex");
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",manifest=Buffer.from('<manifest package="com.ejemplo.mapa"/>'),
 old=Buffer.from("\uFEFFhola\r\nmundo\r\n"),edit=Buffer.from("\uFEFFadiós\r\nmundo\r\n"),other=Buffer.from("\uFEFFotro\r\nmundo\r\n");
const refs=[
 {ruta:"AndroidManifest.xml",fisica:"objetos/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",bytes:manifest.length,sha256:sha(manifest)},
 {ruta:"res/raw/a.txt",fisica:"objetos/cccccccc-cccc-4ccc-8ccc-cccccccccccc",bytes:old.length,sha256:sha(old)},
 {ruta:"res/raw/c.txt",fisica:"objetos/dddddddd-dddd-4ddd-8ddd-dddddddddddd",bytes:edit.length,sha256:sha(edit)},
 {ruta:"res/raw/c.txt",fisica:"objetos/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",bytes:other.length,sha256:sha(other)}
];
function hash(name,datos){return sha(["f\tAndroidManifest.xml\t"+manifest.length+"\t"+sha(manifest),"d\tres\t0\t","d\tres/raw\t0\t","f\tres/raw/"+name+"\t"+datos.length+"\t"+sha(datos)].join("\n"));}
(async()=>{
 const server=createServer(async(req,res)=>{
   const n=new URL(req.url,"http://localhost").pathname.slice(1);
   if(!n)return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>Editor snapshot fixture</title>");
   if(!/^[a-zA-Z0-9_/-]+\.(?:mjs|js)$/.test(n))return res.writeHead(404).end();
   const f=resolve(__dirname,n);if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
   try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(f));}catch{res.end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port,externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
   async function pagina(){
     const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url);
     await p.evaluate(async pid=>{
       window.r=await import("/referencias-mapa-fixture.mjs");window.s=await import("/lectura-mapa-fixture.mjs");
       window.f=await import("/fuente-snapshot-build.mjs");window.ed=await import("/lectura-editor-snapshot.mjs");window.z=await import("/proyecto.js");
       const i=await import("/almacen-proyectos.mjs");window.identidad=i.crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture editor"});
       window.host=r.abrirReferenciasMapaFixture(pid,{version:1,certificarAlcance:a=>a.proyecto===pid&&a.version===1&&a.espacio===r.ESPACIO_REFERENCIAS_FIXTURE});
       window.capture=async hash=>{
         const snap=await s.capturarLecturaMapaFixture(host,identidad);
         const fuente=await f.abrirFuenteSnapshotBuild({version:1,captura:snap,huella:hash,proyecto:pid});
         const lector=ed.abrirLecturaEditorSnapshot({version:1,fuente,proyecto:pid});
         return {snap,fuente,lector};
       };
       window.foto=async()=>{
         const root=await navigator.storage.getDirectory(),d=await (await (await root.getDirectoryHandle(r.ESPACIO_REFERENCIAS_FIXTURE)).getDirectoryHandle(pid)).getDirectoryHandle("objetos"),out=[];
         for await(const [key,h] of d.entries()){const file=await h.getFile();out.push([key,file.size,file.lastModified,[...new Uint8Array(await file.arrayBuffer())]]);}
         return out.sort(([a],[b])=>a<b?-1:a>b?1:0);
       };
       window.vista=async c=>{
         const paths=await c.lector.listar(),out={};
         for(const p of paths)out[p]=(await c.lector.leerTexto(c.lector.ruta(p))).texto;
         return {revision:c.lector.revision,paths,out,build:await c.fuente.procesar(),vigente:await c.lector.sigueVigente()};
       };
       window.intentar=async({revision,ruta,fisicaAnterior,antes,nueva})=>{
         try{await host.confirmarEdicionPresembrada(revision,ruta,{fisicaAnterior,antes:new Uint8Array(antes),nueva});return "ok";}
         catch(e){return e.message;}
       };
     },pid);
     return p;
   }
   const a=await pagina(),b=await pagina();
   await a.evaluate(async({pid,refs,bytes})=>{
     const root=await navigator.storage.getDirectory(),d=await (await (await root.getDirectoryHandle(r.ESPACIO_REFERENCIAS_FIXTURE,{create:true})).getDirectoryHandle(pid,{create:true})).getDirectoryHandle("objetos",{create:true});
     for(let i=0;i<refs.length;i++){const h=await d.getFileHandle(refs[i].fisica.slice(8),{create:true}),w=await h.createWritable();await w.write(new Uint8Array(bytes[i]));await w.close();}
     await host.instalar(refs.slice(0,2));
   },{pid,refs,bytes:[[...manifest],[...old],[...edit],[...other]]});
   const physical=await a.evaluate(()=>foto());
   await a.evaluate(async h=>{window.first=await capture(h);},hash("a.txt",old));
   const original=await a.evaluate(()=>vista(first));
   assert.deepEqual(original.paths,["AndroidManifest.xml","res/raw/a.txt"]);assert.equal(original.out["res/raw/a.txt"],old.toString());
   const denied=await a.evaluate(()=>{
     try{ed.abrirLecturaEditorSnapshot({version:0,fuente:first.fuente,proyecto:identidad.id});return false;}catch{return true;}
   });assert.equal(denied,true);
   await b.evaluate(()=>host.renombrar(0,"res/raw/a.txt","res/raw/c.txt"));
   assert.equal(await a.evaluate(()=>first.lector.sigueVigente()),false);
   assert.equal((await a.evaluate(()=>vista(first))).out["res/raw/a.txt"],old.toString());
   await a.evaluate(async h=>{window.renamed=await capture(h);},hash("c.txt",old));
   await b.evaluate(async h=>{window.renamed=await capture(h);},hash("c.txt",old));
   const moved=await a.evaluate(()=>vista(renamed));assert.deepEqual(moved.paths,["AndroidManifest.xml","res/raw/c.txt"]);
   const args={revision:1,ruta:"res/raw/c.txt",fisicaAnterior:refs[1].fisica,antes:[...old],nueva:refs[2]};
   assert.match(await a.evaluate(x=>intentar({...x,antes:[...x.antes.slice(0,-1),0]}),args),/Conflicto/);
   assert.match(await a.evaluate(x=>intentar({...x,nueva:{...x.nueva,sha256:"0".repeat(64)}}),args),/Contenido/);
   const race=await Promise.all([a.evaluate(x=>intentar(x),args),b.evaluate(x=>intentar(x),{...args,nueva:refs[3]})]);
   assert.equal(race.filter(x=>x==="ok").length,1);
   assert.match(race.find(x=>x!=="ok"),/Conflicto|obsoleta/);
   const winner=race[0]==="ok"?edit:other;
   assert.equal(await a.evaluate(()=>renamed.lector.sigueVigente()),false);
   assert.equal((await b.evaluate(()=>vista(renamed))).out["res/raw/c.txt"],old.toString());
   await a.close();await b.close();
   const c=await pagina();
   const updated=await c.evaluate(async h=>{window.final=await capture(h);return vista(final);},hash("c.txt",winner));
   assert.equal(updated.revision,2);assert.equal(updated.out["res/raw/c.txt"],winner.toString());
   assert.equal(updated.vigente,true);assert.notEqual(updated.build,moved.build);assert.notEqual(moved.build,original.build);
   const info=await c.evaluate(async()=>{
     const path=final.lector.ruta("res/raw/c.txt"),v=await final.lector.leerTexto(path);
     return {visible:v.formato.visible,exacto:v.formato.textoExacto(v.formato.visible),uuid:final.fuente.identidad.id,readOnly:typeof final.lector.fs.escribir==="undefined"};
   });
   assert.equal(info.exacto,winner.toString());assert.equal(info.uuid,pid);assert.equal(info.readOnly,true);
   assert.deepEqual(await c.evaluate(()=>foto()),physical);
   assert.deepEqual(await c.evaluate(async()=>{const x=[];for await(const n of (await navigator.storage.getDirectory()).keys())x.push(n);return x;}),["apkc-mapa-referencias-fixture"]);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({touch,uuid:pid,revision:updated.revision,original:original.build,renamed:moved.build,edited:updated.build,result:"PASS shared editor/build source, explorer names, UTF8 exact, edit CAS, old snapshots stale, close/reopen, objects unchanged"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
