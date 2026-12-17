/* Studio permissions fallback using the real shared modal and request modules. */
const {chromium}=require('playwright'),assert=require('node:assert/strict'),
  fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const site=fs.realpathSync(process.argv[2]);
const c=http.createServer((req,res)=>{
  if(req.method!=='GET')return res.writeHead(405).end();
  if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><body></body>');
  const name=req.url.slice(1);
  if(!/^[a-z][a-z0-9-]*\.m?js$/.test(name))return res.writeHead(404).end();
  try {
    const file=path.join(site,name);
    const bytes=fs.readFileSync(file);
    res.writeHead(200,{'Content-Type':'text/javascript','X-Content-Type-Options':'nosniff'}).end(bytes);
  } catch {res.writeHead(404).end();}
});
(async()=>{await new Promise(r=>c.listen(0,'127.0.0.1',r));const b=await chromium.launch({executablePath:process.env.CHROME,args:['--disable-dev-shm-usage']});try{
for(const touch of [false,true]){const p=await b.newPage({hasTouch:touch});await p.goto('http://127.0.0.1:'+c.address().port);
await p.evaluate(async()=>{
const {montarDialogoPermisosAndroid}=await import('/shared-emulator.mjs'),
 {instalarDialogoPeticiones}=await import('/permisos.js'), {EVENTO_PREVIA}=await import('/vista-previa.js');
document.body.innerHTML='<button id="previa-permisos">Ajustes</button><dialog id="previa-permisos-dialogo"><label><input class="previa-permisos-caja" type="checkbox"><code>android.permission.CAMERA</code></label></dialog><dialog id="dialogo-peticion-permisos"><div id="dialogo-peticion-permisos-cuerpo"></div><button id="permiso-peticion-permitir">Permitir</button><button id="permiso-peticion-denegar">Denegar</button></dialog>';
const boton=document.querySelector('#previa-permisos'), d=document.querySelector('#previa-permisos-dialogo');
window.scope={permitirApertura:false,tocadas:0};
d.querySelector('input').addEventListener('change',()=>window.scope.tocadas++);
montarDialogoPermisosAndroid(boton,d,{soloConfiable:false,preparar:()=>window.scope.permitirApertura});
instalarDialogoPeticiones({documento:document,panel:{identidadPermisos:()=> 'com.prueba|'+('1'.repeat(64))}});
document.dispatchEvent(new CustomEvent(EVENTO_PREVIA,{detail:{modelo:{paquete:'com.prueba',ejecucion:{solicitudesPermisos:[{permisos:['android.permission.CAMERA']}]}}}}));
});
const pedido=p.locator('#dialogo-peticion-permisos'),click=()=>touch?pedido.getByText('Permitir').tap():pedido.getByText('Permitir').click();
await pedido.waitFor();await click();await pedido.locator('#dialogo-peticion-permisos-aviso').waitFor();
assert.equal(await p.evaluate(()=>scope.tocadas),0);
await p.evaluate(()=>scope.permitirApertura=true);await click();await pedido.waitFor({state:'hidden'});
assert.deepEqual(await p.evaluate(()=>[scope.tocadas,document.querySelector('input').checked,document.querySelector('#previa-permisos-dialogo').open]),[1,true,false]);
console.log('PRODUCTION_FALLBACK_REFUSES_STALE_CLOSED_BOX_THEN_DELIVERS_ON_RETRY',touch);await p.close();
}}finally{await b.close();c.close()}})().catch(e=>{console.error(e);c.close();process.exitCode=1});
