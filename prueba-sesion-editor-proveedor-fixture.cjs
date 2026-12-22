const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const sha=b=>createHash("sha256").update(b).digest("hex");
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",manifest='<manifest package="com.ejemplo.mapa"/>',original="primero\nsegundo\n",edited="primero\neditado\n";
function hash(name,contents){
 const rows=[["AndroidManifest.xml",manifest],["res",null],["res/raw",null],["res/raw/"+name,contents],["res/raw/otra.txt","otra"]].sort(([a],[b])=>a<b?-1:a>b?1:0);
 return sha(rows.map(([r,t])=>t===null?"d\t"+r+"\t0\t":"f\t"+r+"\t"+Buffer.byteLength(t)+"\t"+sha(Buffer.from(t))).join("\n"));
}
(async()=>{
 const server=createServer(async(req,res)=>{
   const n=new URL(req.url,"http://localhost").pathname.slice(1);
   if(!n)return res.writeHead(200,{"Content-Type":"text/html"}).end('<!doctype html><title>Harness sesión fixture</title><details id="panel" open><summary>Explorador</summary><ul id="arbol"></ul></details><textarea id="texto" rows="6"></textarea><button id="guardar">Guardar prueba</button><button id="renombrar">Renombrar prueba</button><output id="estado"></output>');
   if(!/^[a-zA-Z0-9_/-]+\.(?:mjs|js)$/.test(n))return res.writeHead(404).end();
   const f=resolve(__dirname,n);if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
   try{const b=await readFile(f);res.writeHead(200,{"Content-Type":"text/javascript"}).end(b);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port,externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
   const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url);
   await p.evaluate(async({pid,manifest,original})=>{
     const writer=await import("/escritor-snapshot-fixture.mjs"),id=await import("/almacen-proyectos.mjs"),s=await import("/sesion-editor-proveedor-fixture.mjs");
     const {montarArbolArchivos}=await import("/arbol-archivos-copia.mjs"),{posicionCampoEditor,restaurarCampoEditor}=await import("/sesion-vista-editor.mjs");
     window.identidad=id.crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture sesión"});
     window.host=writer.abrirEscritorSnapshotFixture(pid,{version:2,certificarAlcance:a=>a.proyecto===pid&&a.version===2&&a.espacio==="apkc-escritor-snapshot-fixture-v2"});
     const enc=t=>new TextEncoder().encode(t);
     await host.instalar([["AndroidManifest.xml",enc(manifest)],["res/raw/a.txt",enc(original)],["res/raw/otra.txt",enc("otra")]]);
     window.abrirSesion=()=>s.abrirSesionEditorProveedorFixture({version:2,host,identidad,certificarAlcance:a=>a.proyecto===pid&&a.version===2&&a.espacio==="sesion-editor-fixture-v2"});
     window.sesion=await abrirSesion();window.destino="res/raw/c.txt";
     const panel=document.querySelector("#panel"),tree=document.querySelector("#arbol"),texto=document.querySelector("#texto"),status=document.querySelector("#estado");
     let arbol;
     function pintar({recrear=false,restaurar=false}={}){
       const state=sesion.estado(),v=state.pestanas.find(x=>x.ruta===state.activa)?.estado;
       if(recrear||!arbol){arbol?.persistir();tree.replaceChildren();arbol=montarArbolArchivos(tree,state.archivos,abrir,{id:pid,panel});}
       arbol.actualizar(state.activa,state.pestanas.filter(x=>x.estado.sucio).map(x=>({ruta:x.ruta,conflicto:false})),state.ocupado);
       if(v&&texto.value!==v.texto)texto.value=v.texto;
       if(v&&restaurar)restaurarCampoEditor(texto,{inicio:v.seleccion[0],fin:v.seleccion[1],direccion:"forward",arriba:v.scroll[0],izquierda:v.scroll[1]});
     }
     function recordar(){
       const r=sesion.estado().activa;if(!r)return;const p=posicionCampoEditor(texto);
       sesion.mover(r,{seleccion:[p.inicio,p.fin],scroll:[p.arriba,p.izquierda]});
     }
     async function abrir(r){
       recordar();await sesion.abrir(r);pintar({restaurar:true});status.value="abierto";
     }
     texto.addEventListener("input",()=>{
       const r=sesion.estado().activa;if(!r)return;const p=posicionCampoEditor(texto);
       sesion.editar(r,texto.value,{seleccion:[p.inicio,p.fin],scroll:[p.arriba,p.izquierda]});pintar();status.value="editado";
     });
     texto.addEventListener("compositionstart",()=>sesion.componer(true));
     texto.addEventListener("compositionend",()=>sesion.componer(false));
     document.querySelector("#guardar").onclick=async()=>{try{recordar();const result=await sesion.guardar(sesion.estado().activa);pintar({restaurar:true});status.value=result.ok?"guardado":"error";}catch(e){status.value=e.message;}};
     document.querySelector("#renombrar").onclick=async()=>{
       try{recordar();const state=sesion.estado(),doc=state.pestanas.find(x=>x.ruta===state.activa);
         await sesion.renombrar(doc.documento,window.destino);pintar({recrear:true,restaurar:true});status.value="renombrado";
       }catch(e){status.value=e.message;}
     };
     pintar({recrear:true});
   },{pid,manifest,original});
   // Existing explorer component, genuine click/tap targets. Test-only
   // textarea and buttons are harness controls, not a second product UI.
   const press=async loc=>touch?loc.tap():loc.click();
   await press(p.getByText("res",{exact:true}));await press(p.getByText("raw",{exact:true}));
   await press(p.locator('button[title="res/raw/otra.txt"]'));await p.waitForFunction(()=>document.querySelector("#texto").value==="otra");
   await press(p.locator('button[title="res/raw/a.txt"]'));await p.waitForFunction(t=>document.querySelector("#texto").value===t,original);
   const before=await p.evaluate(()=>sesion.estado()),docId=before.pestanas[1].documento;
   const oldCat=await p.evaluate(()=>host.catalogo()),oldRef=oldCat.filas.find(f=>f.ruta==="res/raw/a.txt");
   assert.equal(docId,oldRef.documento);
   await p.locator("#texto").fill(edited);
   await press(p.locator("#renombrar"));await p.waitForFunction(()=>document.querySelector("#estado").value.includes("borradores"));
   assert.equal(await p.locator("#texto").inputValue(),edited);
   assert.equal((await p.evaluate(()=>host.catalogo())).revision,0);
   await press(p.locator("#guardar"));await p.waitForFunction(()=>document.querySelector("#estado").value==="guardado");
   const saved=await p.evaluate(()=>host.catalogo()),ref=saved.filas.find(f=>f.ruta==="res/raw/a.txt");
   assert.equal(saved.revision,1);assert.equal(ref.documento,docId);assert.notEqual(ref.blob,oldRef.blob);
   await p.locator("#texto").evaluate(t=>{t.focus();t.setSelectionRange(1,5);t.dispatchEvent(new CompositionEvent("compositionstart"));});
   await press(p.locator("#renombrar"));await p.waitForFunction(()=>document.querySelector("#estado").value.includes("Composición"));
   assert.equal((await p.evaluate(()=>host.catalogo())).revision,1);
   await p.locator("#texto").evaluate(t=>{t.dispatchEvent(new CompositionEvent("compositionend"));t.focus();t.setSelectionRange(1,5);});
   await press(p.locator("#renombrar"));await p.waitForFunction(()=>document.querySelector("#estado").value==="renombrado");
   const after=await p.evaluate(()=>sesion.estado()),current=await p.evaluate(()=>host.catalogo());
   assert.equal(after.revision,2);assert.equal(after.pestanas.length,2);
   assert.equal(after.pestanas[0].ruta,before.pestanas[0].ruta);
   assert.equal(after.pestanas[1].documento,docId);
   assert.equal(after.pestanas[1].estado.texto,edited);
   assert.deepEqual(after.pestanas[1].estado.seleccion,[1,5]);
   assert.equal(after.pestanas[1].estado.puedeDeshacer,true);
   assert.match(after.activa,/\/c\.txt$/);
   assert.equal(current.filas.find(f=>f.ruta==="res/raw/c.txt").blob,ref.blob);
   assert.equal(await p.locator('button[title="res/raw/a.txt"]').count(),0);
   assert.equal(await p.locator('button[title="res/raw/c.txt"][aria-current="true"]').count(),1);
   const selection=await p.locator("#texto").evaluate(t=>[t.selectionStart,t.selectionEnd]);assert.deepEqual(selection,[1,5]);
   const capture=await p.evaluate(async h=>{const r=await sesion.capturar(h),z=await import("/proyecto.js");
     return {revision:r.revision,hash:r.revisionBuild,entries:(await z.leerZip(r.zip)).map(x=>[x.ruta,[...(x.datos??[])]])};
   },hash("c.txt",edited));
   assert.equal(capture.revision,2);assert.deepEqual(capture.entries.find(([r])=>r==="res/raw/c.txt")[1],[...Buffer.from(edited)]);
   assert(!capture.entries.some(([r])=>r==="res/raw/a.txt"));
   assert.deepEqual(await p.evaluate(async()=>{const out=[];for await(const n of (await navigator.storage.getDirectory()).keys())out.push(n);return out;}),[]);
   await assert.rejects(p.evaluate(()=>abrirSesion()),/Otra sesión/);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   await p.evaluate(()=>sesion.cerrar());
   console.log(JSON.stringify({touch,uuid:pid,revision:capture.revision,hash:capture.hash,result:"PASS actual explorer, edit/save, dirty/IME rename veto, docID/tab/history/selection preserved, ZIP and build hash"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
