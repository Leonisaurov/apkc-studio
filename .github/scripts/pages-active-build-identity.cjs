/* Opt-in local smoke: supply two synthetic APKs with the same package and different labels.
 * node .github/scripts/pages-active-build-identity.cjs SITE ORIGINAL_APK REPLACEMENT_APK [green|red] [APK_WITH_READ_PERMISSION]
 * The fixtures stay on disk and are passed only to localhost Chromium. */
const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright');
const [site,a,b,mode='green',permiso]=process.argv.slice(2);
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
 await p.goto(origin);await p.waitForFunction(()=>!!navigator.serviceWorker.controller&&window.crossOriginIsolated);
 await p.evaluate(async()=>{
   const m=await import('./pestana.js'); await m.correr(['create','/proyecto']);
   await m.hospedador.cwd('/proyecto');
   await (await import('./vistas.js')).mostrar('vista');
   document.getElementById('vista-modo-emulador')?.click();
   const input=document.createElement('input');input.type='file';input.id='fixture';document.body.append(input);
   window.t={m,v:await import('./vista-previa.js')};
 });
 const write=async f=>{await p.locator('#fixture').setInputFiles(f);
  return p.evaluate(async()=>{const b=new Uint8Array(await document.getElementById('fixture').files[0].arrayBuffer());return t.m.hospedador.escribir('/proyecto/build/app.apk',b);});};
 assert.notEqual((await write(action==='permisos'?permiso:a))?.tipo,'error');
 await p.evaluate(async()=>{const u=await import('./ultima-apk.js');await u.guardarUltimaApk(t.m.hospedador,'/proyecto/build/app.apk',{tipo:'debug'});return !!(await t.m.previsualizarLoCompilado());});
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
 // A second tab writes the competing build into the same project OPFS.
 const writer=await ctx.newPage();
 await writer.goto(origin);
 await writer.waitForFunction(()=>!!navigator.serviceWorker.controller&&window.crossOriginIsolated);
 await writer.evaluate(()=>{const input=document.createElement('input');input.type='file';input.id='fixture';document.body.append(input);});
 await writer.locator('#fixture').setInputFiles(b);
 const rival=await writer.evaluate(async()=>{
   const m=await import('./pestana.js');const b=new Uint8Array(await document.getElementById('fixture').files[0].arrayBuffer());
   return m.conBloqueo(()=>m.hospedador.escribir('/proyecto/build/app.apk',b));
 });
 assert.notEqual(rival?.tipo,'error');
 await writer.close();
 if(action==='reiniciar') await p.locator('#vista-reiniciar').evaluate(b=>b.click());
 else if(action==='permisos') await p.locator('#vista-permisos-dialogo label').filter({hasText:'android.permission.READ_EXTERNAL_STORAGE'}).locator('input').click();
 else await p.locator('#previa-idioma-app').evaluate(e=>{e.value='es-MX';e.dispatchEvent(new Event('change'));});
 await p.waitForFunction(({mode,before})=>{
  const m=t.v.modeloActual(), list=n=>n?[n,...(n.hijos||[]).flatMap(list)]:[];
  const txt=list(m?.raiz).map(n=>n.textoDinamico||n.texto).filter(Boolean);
  if(mode==='red')return !!m?.paquete && JSON.stringify(txt)!==JSON.stringify(before.txt);
  return Array.from(document.querySelectorAll('#previa-detalle-modelo,#vista-lado-detalle,#vista-estado')).some(el=>/APK.*(?:cambi|coincide|identidad)/i.test(el.textContent));
 },{mode,before});
 const after=await estado(); console.log(mode,action,{before,after});
 if(mode==='green'){
   assert.deepEqual({pkg:after.pkg,txt:after.txt,locale:after.locale,session:after.session,permissions:after.permissions},
     {pkg:before.pkg,txt:before.txt,locale:before.locale,session:before.session,permissions:before.permissions});
   if(action==="permisos"){
     assert.equal(await p.locator('#vista-permisos-dialogo label').filter({hasText:'android.permission.READ_EXTERNAL_STORAGE'}).locator('input').isChecked(),true);
     await p.keyboard.press('Escape');
   }
 }
 // Deliberate "Use latest APK" can still reload the saved copy; it does not use mutable build path.
 await p.locator('#vista-usar-ultima').evaluate(b=>b.click());
 await p.waitForFunction(({pkg,txt,session})=>{const m=t.v.modeloActual();const list=n=>n?[n,...(n.hijos||[]).flatMap(list)]:[];
  return m?.paquete===pkg&&t.m.PREVIA_PANEL.idSesion()!==session&&JSON.stringify(list(m?.raiz).map(n=>n.textoDinamico||n.texto).filter(Boolean))===JSON.stringify(txt);},{...before,session:after.session});
 await ctx.close();
}
}finally{await chrome?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
