/* Opt-in local smoke: supply two synthetic APKs with the same package and different labels.
 * node .github/scripts/pages-active-build-identity.cjs SITE ORIGINAL_APK REPLACEMENT_APK [green|red] [APK_WITH_READ_PERMISSION] [build|latest]
 * The fixtures stay on disk and are passed only to localhost Chromium. */
const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict'),path=require('node:path'),{createHash}=require('node:crypto');
const {chromium}=require('playwright');
const [site,a,b,mode='green',permiso,source='build']=process.argv.slice(2);
assert.ok(['build','latest'].includes(source));
const prefix='/apkc-studio/';
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://127.0.0.1');
  if(req.method!=='GET'||!u.pathname.startsWith(prefix))return res.writeHead(404).end();
  const f=path.resolve(site,u.pathname.slice(prefix.length)||'index.html');
  if(!f.startsWith(site+'/'))return res.writeHead(404).end();
  try{const data=fs.readFileSync(f);res.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm'}[path.extname(f)]||'application/octet-stream','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}).end(data);}catch{res.writeHead(404).end();}
});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port+prefix;
let chrome;try{
chrome=await chromium.launch({executablePath:process.env.CHROME});
for(const action of ['reiniciar','idioma',...(permiso?['permisos']:[])]){
 const ctx=await chrome.newContext(); const p=await ctx.newPage(); await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 await p.goto(origin);await p.waitForFunction(()=>window.crossOriginIsolated);
 await p.evaluate(async()=>{
   const m=await import('./pestana.js'); await m.correr(['create','/proyecto']);
   await m.hospedador.cwd('/proyecto');
   await (await import('./vistas.js')).mostrar('vista');
   document.getElementById('vista-modo-emulador')?.click();
   const input=document.createElement('input');input.type='file';input.id='fixture';document.body.append(input);
   window.t={m,v:await import('./vista-previa.js')};
 });
 // Check the persisted APK from the browser's OPFS, not the reader worker's
 // cache. Probing must not refresh that worker ahead of the production guard.
 const shaFixture=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const shaDisco=()=>p.evaluate(async(source)=>{
   const root=await navigator.storage.getDirectory();
   const dir=source==='latest'?await root.getDirectoryHandle('sdk'):
     await (await root.getDirectoryHandle('proyecto')).getDirectoryHandle('build');
   const file=await (await dir.getFileHandle(source==='latest'?'ultimo.apk':'app.apk')).getFile();
   return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))]
     .map(byte=>byte.toString(16).padStart(2,'0')).join('');
 },source);
 const write=async f=>{await p.locator('#fixture').setInputFiles(f);
  return p.evaluate(async()=>{const b=new Uint8Array(await document.getElementById('fixture').files[0].arrayBuffer());return t.m.hospedador.escribir('/proyecto/build/app.apk',b);});};
 assert.notEqual((await write(action==='permisos'?permiso:a))?.tipo,'error');
 await p.evaluate(async({source,action})=>{
  const u=await import('./ultima-apk.js');
  await u.guardarUltimaApk(t.m.hospedador,'/proyecto/build/app.apk',{tipo:'debug',
    paquete:action==='permisos'?'com.hola.navega':'com.hola.contador'});
  if(source==='latest')document.getElementById('vista-usar-ultima').click();
  else await t.m.previsualizarLoCompilado();
 },{source,action});
 if(source==='latest')await p.waitForFunction(()=>!!t.v.modeloActual()?.ejecucion);
 const estado=()=>p.evaluate(()=>{const m=t.v.modeloActual();const list=n=>n?[n,...(n.hijos||[]).flatMap(list)]:[];
   return {pkg:m?.paquete,txt:list(m?.raiz).map(n=>n.textoDinamico||n.texto).filter(Boolean),live:!!m?.ejecucion,permissions:t.m.PREVIA_PANEL.permisosConcedidos(),locale:document.getElementById("previa-idioma-app")?.value,session:t.m.PREVIA_PANEL.idSesion(),status:[document.getElementById('previa-detalle-modelo')?.textContent,document.getElementById('vista-lado-detalle')?.textContent,document.getElementById('vista-estado')?.textContent]};
 });
 let before=await estado();if(!before.live){
  await p.locator('#vista-atras').evaluate(b=>b.click());
  await p.waitForFunction(()=>!!t.v.modeloActual()?.ejecucion);
  before=await estado();
 }
 assert.ok(before.live&&before.txt.length,before);
 // Control: the exact same APK remains restartable before its backup is overwritten.
 if(mode==='green'){
   await p.evaluate(()=>t.v.repintarVistaPrevia());
   const control=await estado();
   await p.evaluate(()=>{window.modeloControl=t.v.modeloActual();});
   if(action==='reiniciar') await p.locator('#vista-reiniciar').evaluate(b=>b.click());
   else if(action==='permisos'){
     const modal=p.locator('#vista-permisos-dialogo');
     const leer=modal.locator('label').filter({hasText:'android.permission.READ_EXTERNAL_STORAGE'}).locator('input');
     await p.locator('#vista-permisos').click();
     await modal.waitFor();
     assert.equal(await leer.isChecked(),false);
     await leer.click();
     await p.waitForFunction(()=>t.m.PREVIA_PANEL.permisosConcedidos().includes('android.permission.READ_EXTERNAL_STORAGE')&&
       JSON.parse(localStorage.getItem('apkc-studio/permisos/v1/'+encodeURIComponent(t.m.PREVIA_PANEL.identidadPermisos()))||'null')?.concedidos?.includes('android.permission.READ_EXTERNAL_STORAGE'));
     await p.keyboard.press('Escape');
     await modal.waitFor({state:'hidden'});
   } else await p.locator('#previa-idioma-app').evaluate(e=>{e.value='es';e.dispatchEvent(new Event('change'));});
   await p.waitForFunction(({session,txt})=>{const m=t.v.modeloActual();
    const list=n=>n?[n,...(n.hijos||[]).flatMap(list)]:[];
    return m!==window.modeloControl&&t.m.PREVIA_PANEL.idSesion()!==session&&JSON.stringify(list(m?.raiz).map(n=>n.textoDinamico||n.texto).filter(Boolean))===JSON.stringify(txt);
   },control);
   before=await estado();
   if(action==="permisos"){
     // A permission-driven relaunch must retain the receipt for subsequent Restart.
     const grant=before;
     await p.evaluate(()=>{window.modeloControl=t.v.modeloActual();});
     await p.locator('#vista-reiniciar').evaluate(b=>b.click());
     await p.waitForFunction(id=>t.v.modeloActual()!==window.modeloControl&&t.m.PREVIA_PANEL.idSesion()!==id,grant.session);
     before=await estado();
     assert.deepEqual(before.permissions,["android.permission.READ_EXTERNAL_STORAGE"]);
     const modal=p.locator('#vista-permisos-dialogo');
     await p.locator('#vista-permisos').click();
     await modal.waitFor();
     console.log("BUILD_PERMISSION_CAN_RELAUNCH_AND_RESTART",grant.session,before.session);
   }
   if(action==="idioma")assert.equal(before.locale,"es");
   console.log("UNCHANGED_APK_CAN_RESTART",action,control.session,before.session);
 }
 if(mode==='red'&&action==='permisos'){
   await p.locator('#vista-permisos').click();
   await p.locator('#vista-permisos-dialogo').waitFor();
 }
 // A second tab uses the normal writer for the shared cache; for build it
 // holds the same project lock used for compilation.
 const writer=await ctx.newPage();
 await writer.goto(origin);
 await writer.waitForFunction(()=>window.crossOriginIsolated);
 await writer.evaluate(()=>{const input=document.createElement('input');input.type='file';input.id='fixture';document.body.append(input);});
 await writer.locator('#fixture').setInputFiles(b);
 const shaAntes=shaFixture(action==='permisos'?permiso:a), shaNuevo=shaFixture(b);
 assert.notEqual(shaAntes,shaNuevo,'replacement fixture must contain different APK bytes');
 assert.equal(await shaDisco(),shaAntes,'active APK must still be backed by the original fixture before replacement');
 const rival=await writer.evaluate(async(source)=>{
   const m=await import('./pestana.js');const b=new Uint8Array(await document.getElementById('fixture').files[0].arrayBuffer());
   if(source==='latest'){
     const u=await import('./ultima-apk.js');
     const escrita=await m.hospedador.escribir('/proyecto/build/.otra.apk',b);
     if(escrita?.tipo==='error')return escrita;
     return u.guardarUltimaApk(m.hospedador,'/proyecto/build/.otra.apk',{paquete:'com.hola.contador'});
   }
   return m.conBloqueo(()=>m.hospedador.escribir('/proyecto/build/app.apk',b));
 },source);
 assert.notEqual(rival?.tipo,'error');
 await writer.close();
 await p.bringToFront();
 assert.equal(await shaDisco(),shaNuevo,'writer must have actually replaced the APK in shared OPFS');
 if(source==='latest')assert.equal(rival?.sha256,shaNuevo,'latest metadata must agree with the replacement bytes');
 if(mode==='green')await p.evaluate(source=>{
   // Guest repaint can replace the live status between Playwright polls.
   // Capture the *exact* fresh refusal from the real production status.
   const frase=source==='latest'?'La APK activa ya no coincide con la última copia guardada.':
     'La APK activa ya no coincide con el build guardado.';
   const el=document.getElementById('vista-lado-detalle');
   window.rechazoActivo=false;
   const observer=new MutationObserver(records=>{
     if(![...records.flatMap(r=>[...r.addedNodes].map(n=>n.textContent)),el.textContent]
       .some(text=>text?.startsWith(frase)))return;
     window.rechazoActivo=true;
     observer.disconnect();
   });
   observer.observe(el,{childList:true});
 },source);
 if(action==='reiniciar') await p.locator('#vista-reiniciar').click();
 else if(action==='permisos') {
   const leer=p.locator('#vista-permisos-dialogo label').filter({hasText:'android.permission.READ_EXTERNAL_STORAGE'}).locator('input');
   if(mode==='green'){
     await leer.focus();
     await leer.evaluate(caja=>{window.cajaPermisoAnterior=caja;});
     await p.keyboard.press('Space');
   } else await leer.click();
 }
 else await p.locator('#previa-idioma-app').evaluate(e=>{e.value='es-MX';e.dispatchEvent(new Event('change'));});
 await p.waitForFunction(({mode,before})=>{
  const m=t.v.modeloActual(), list=n=>n?[n,...(n.hijos||[]).flatMap(list)]:[];
  const txt=list(m?.raiz).map(n=>n.textoDinamico||n.texto).filter(Boolean);
  if(mode==='red')return !!m?.paquete && JSON.stringify(txt)!==JSON.stringify(before.txt);
  return window.rechazoActivo;
 },{mode,before});
 const after=await estado(); console.log(mode,action,{before,after});
 if(mode==='green'){
   assert.deepEqual({pkg:after.pkg,txt:after.txt,locale:after.locale,session:after.session,permissions:after.permissions},
     {pkg:before.pkg,txt:before.txt,locale:before.locale,session:before.session,permissions:before.permissions});
   if(action==="permisos"){
     const leer=p.locator('#vista-permisos-dialogo label').filter({hasText:'android.permission.READ_EXTERNAL_STORAGE'}).locator('input');
     await p.waitForFunction(()=>window.cajaPermisoAnterior.isConnected===false);
     assert.equal(await leer.isChecked(),true);
     assert.equal(await leer.evaluate(caja=>document.activeElement===caja),true,'restore focus to the same permission after rollback');
     console.log('APK_PERMISSION_ROLLBACK_RETAINS_KEYBOARD_FOCUS',source);
     await p.keyboard.press('Escape');
     if(source==='latest'){
       await p.locator('#vista-permisos-dialogo').waitFor({state:'hidden'});
       await p.evaluate(()=>document.getElementById('vista-lado-detalle').textContent='Comprobando…');
       await p.locator('#vista-permisos').click();
       await p.waitForFunction(()=>document.getElementById('vista-lado-detalle')?.textContent.includes('no coincide con la última copia guardada'));
       assert.equal(await p.locator('#vista-permisos-dialogo').isVisible(),false);
       console.log('LATEST_APK_REFUSES_TO_SHOW_REPLACEMENT_PERMISSIONS');
     }
   }
 }
 // Deliberate "Use latest APK" can still reload the saved copy; it does not use mutable build path.
 await p.locator('#vista-usar-ultima').evaluate(b=>b.click());
 await p.waitForFunction(({pkg,txt,session,source})=>{const m=t.v.modeloActual();const list=n=>n?[n,...(n.hijos||[]).flatMap(list)]:[];
  const textos=list(m?.raiz).map(n=>n.textoDinamico||n.texto).filter(Boolean);
  return t.m.PREVIA_PANEL.idSesion()!==session&&(source==='latest'
    ? m?.paquete==='com.hola.contador'&&textos.includes('CONTAR AHORA')&&t.m.PREVIA_PANEL.permisosConcedidos().length===0
    : m?.paquete===pkg&&JSON.stringify(textos)===JSON.stringify(txt));},{...before,session:after.session,source});
 if(mode==='green'&&source==='latest'&&action==='reiniciar'){
   const copia=await estado();
   await p.evaluate(async()=>{
     const h=t.m.hospedador, ruta='/sdk/ultimo.json';
     const guardada=await h.leer(ruta);
     const meta=JSON.parse(new TextDecoder().decode(guardada.bytes));
     meta.sha256='1'.repeat(64);
     await h.escribir(ruta,new TextEncoder().encode(JSON.stringify(meta)));
   });
   await p.locator('#vista-usar-ultima').evaluate(b=>b.click());
   await p.waitForFunction(()=>document.getElementById('vista-lado-detalle')?.textContent.includes('No se pudo verificar la última APK'));
   const fallida=await estado();
   assert.deepEqual({pkg:fallida.pkg,txt:fallida.txt,session:fallida.session,permissions:fallida.permissions},
     {pkg:copia.pkg,txt:copia.txt,session:copia.session,permissions:copia.permissions});
   console.log('LATEST_APK_REFUSES_TORN_METADATA');
 }
 console.log('ACTIVE_APK_IDENTITY_OK',source,action);
 await ctx.close();
}
}finally{await chrome?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
