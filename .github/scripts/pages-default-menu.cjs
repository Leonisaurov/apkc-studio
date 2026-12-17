/* Test the default Studio Android panel with an authored guest menu APK. */
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const http=require('node:http'), {chromium}=require('playwright');
const [siteArg,fixture,ultimaFixture]=process.argv.slice(2);
const site=fs.realpathSync(siteArg),prefix='/apkc-studio/';
const apk=fs.readFileSync(fixture), ultimaApk=fs.readFileSync(ultimaFixture);
assert(apk.length>8 && apk.length<8192 && ultimaApk.length>8 && ultimaApk.length<8192);
const mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const server=http.createServer((req,res)=>{
  const headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
  const u=new URL(req.url,'http://127.0.0.1');
  if(u.searchParams.get('fullscreen-fallback')==='1')headers['Permissions-Policy']='fullscreen=()';
  if(req.method!=='GET'||!u.pathname.startsWith(prefix))return res.writeHead(404).end();
  if(u.pathname===prefix+'fixture.apk')return res.writeHead(200,headers).end(apk);
  if(u.pathname===prefix+'ultima.apk')return res.writeHead(200,headers).end(ultimaApk);
  const file=path.resolve(site,u.pathname.slice(prefix.length)||'index.html');
  if(!file.startsWith(site+path.sep))return res.writeHead(404).end();
  try {const bytes=fs.readFileSync(file);res.writeHead(200,{...headers,'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(bytes);}
  catch {res.writeHead(404).end();}
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port+prefix;
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME||undefined,args:['--disable-dev-shm-usage','--disable-background-networking']});
    for(const touch of [false,true]){
      const ctx=await browser.newContext(touch?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{viewport:{width:1440,height:1000}});
      const p=await ctx.newPage(), errors=[];
      p.on('pageerror',e=>errors.push(String(e)));
      await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
      await p.goto(origin);

      await p.evaluate(async()=>{
        window.modeloParaPrueba=(await import('./vista-previa.js')).modeloActual;
        const {mostrar}=await import('./vistas.js');mostrar('vista');
        document.getElementById('vista-modo-emulador').click();
      });
      const idioma=p.locator('#vista-idioma-app');
      await idioma.waitFor();
      const antesIdioma=await p.evaluate(()=>PREVIA_PANEL.idSesion());
      const catalogo=await p.evaluate(async()=>{
        const {argumentosLocaleApp}=await import('./locale-app.js');
        return [...document.querySelectorAll('#vista-idioma-app option')].map(o=>[o.value,argumentosLocaleApp(o.value)]);
      });
      assert.deepEqual(catalogo,[['',[]],['es',['--locale','es']],['es-MX',['--locale','es-MX']]]);
      await idioma.selectOption('es-MX');
      assert.equal(await p.locator('#previa-idioma-app').inputValue(),'es-MX');
      assert.equal(await p.evaluate(()=>PREVIA_PANEL.idSesion()),antesIdioma);
      await idioma.selectOption('');
      await p.evaluate(async()=>{
        const bytes=await (await fetch('./fixture.apk')).arrayBuffer();
        await PREVIA_PANEL.abrirApkSoltada(new File([bytes],'fixture.apk',{type:'application/vnd.android.package-archive'}));
      });
      const click=async l=>touch?l.tap():l.click();
      await p.waitForFunction(()=>Boolean(modeloParaPrueba()?.ejecucion));
      const session=await p.evaluate(()=>PREVIA_PANEL.idSesion());
      const menu=p.locator('#vista-menu-opciones'), lista=p.locator('#vista-menu-lista');
      assert.equal(await p.locator('iframe').count(),0);
      assert.equal(await p.locator('#vista-actualizar-recursos').isDisabled(),true);
      assert.equal(await p.locator('#previa-actualizar-recursos').isDisabled(),true);
      // The active external APK declares none even when the editor project requests a permission.
      await p.evaluate(async()=>{
        const {hospedador}=await import('./pestana.js');
        const leer=hospedador.texto.bind(hospedador);
        hospedador.texto=(ruta,...args)=>ruta.endsWith('/AndroidManifest.xml')
          ? Promise.resolve('<manifest xmlns:android="http://schemas.android.com/apk/res/android"><uses-permission android:name="android.permission.CAMERA"/></manifest>')
          : leer(ruta,...args);
      });
      const botonPermisos=p.locator('#vista-permisos');
      await click(botonPermisos);
      const permisos=p.locator('#vista-permisos-dialogo');
      await permisos.waitFor();
      assert.equal(await permisos.locator('input[type=checkbox]').count(),0,
        'The external APK must not inherit permissions from the project manifest');
      assert.equal(await botonPermisos.getAttribute('aria-expanded'),'true');
      assert.equal(await botonPermisos.getAttribute('aria-controls'),'vista-permisos-dialogo');
      await p.keyboard.press('Escape');
      await permisos.waitFor({state:'hidden'});
      await p.waitForFunction(()=>document.activeElement?.id==='vista-permisos' &&
        document.activeElement.getAttribute('aria-expanded')==='false');
      await click(botonPermisos);
      await permisos.waitFor();
      await click(permisos.getByRole('button',{name:'Cerrar',exact:true}));
      await permisos.waitFor({state:'hidden'});
      await p.waitForFunction(()=>document.activeElement?.id==='vista-permisos');
      assert.equal(await p.evaluate(()=>PREVIA_PANEL.idSesion()),session);
      await click(menu);
      await lista.waitFor();
      const disabled=lista.getByRole('button',{name:'Disabled guest item'});
      const action=lista.getByRole('button',{name:'Guest action 0'});
      assert.equal(await disabled.isDisabled(),true);
      assert.equal(await lista.getByText('Hidden guest item',{exact:true}).count(),0);
      await click(action);
      const recibo=await p.waitForFunction(()=>{
        const m=modeloParaPrueba();
        if(m?.ejecucion?.menu?.seleccionado==='menu/1' && JSON.stringify(m).includes('MENU_OK 0'))
          return PREVIA_PANEL.idSesion();
        return null;
      });
      assert.equal(await recibo.jsonValue(),session);
      await p.waitForFunction(()=>JSON.stringify(modeloParaPrueba()).includes('MENU_OK 0'));
      assert.equal(await p.evaluate(()=>PREVIA_PANEL.idSesion()),session);
      const paquete=await p.evaluate(async()=>{
        const {hospedador}=await import('./pestana.js');
        const bytes=new Uint8Array(await (await fetch('./ultima.apk')).arrayBuffer());
        const r=await hospedador.escribir('/sdk/ultimo.apk',bytes);
        if(r.tipo==='error') throw Error(r.error);
        return modeloParaPrueba().paquete;
      });
      await click(p.locator('#vista-reiniciar'));
      await p.waitForFunction(({paquete,session})=>{
        const m=modeloParaPrueba();
        return PREVIA_PANEL.idSesion()!==session&&m?.paquete===paquete&&
          !!m.ejecucion&&!m.ejecucion.menu?.seleccionado;
      },{paquete,session});
      await click(p.locator('#vista-usar-ultima'));
      await p.waitForFunction(paquete=>{
        const m=modeloParaPrueba();
        return !!m?.paquete&&m.paquete!==paquete&&m.actividad.endsWith('MainActivity');
      },paquete);
      console.log('APKC_STUDIO_RESTART_ACTIVE_DIFFERS_FROM_OPEN_LAST_OK touch='+touch);

      assert.deepEqual(errors,[]);
      console.log('APKC_STUDIO_DEFAULT_SHARED_GUEST_MENU_OK touch='+touch);
      await ctx.close();
    }
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
