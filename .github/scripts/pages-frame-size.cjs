/* Test Studio frame settings and pointer geometry with an authored localized counter APK.
 * Usage: node pages-frame-size.cjs path/to/apkc-studio counter.apk */
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const http=require('node:http'), {chromium}=require('playwright');
const [siteArg,fixture]=process.argv.slice(2);
const site=fs.realpathSync(siteArg),prefix='/apkc-studio/';
const apk=fs.readFileSync(fixture);
assert(apk.length>8 && apk.length<65536);
const mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const server=http.createServer((req,res)=>{
  const headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
  const u=new URL(req.url,'http://127.0.0.1');
  if(u.searchParams.get('fullscreen-fallback')==='1')headers['Permissions-Policy']='fullscreen=()';
  if(req.method!=='GET'||!u.pathname.startsWith(prefix))return res.writeHead(404).end();
  if(u.pathname===prefix+'fixture.apk')return res.writeHead(200,headers).end(apk);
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
      await ctx.addInitScript(()=>{
        const original=Worker;
        window.workerAndroid=0;
        window.Worker=class extends original {
          constructor(...args) {
            super(...args);
            if(String(args[0]).endsWith('hospedador.js')) window.workerAndroid++;
          }
        };
      });
      const p=await ctx.newPage(), errors=[];
      p.on('pageerror',e=>errors.push(String(e)));
      await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
      await p.goto(origin+(touch?'?fullscreen-fallback=1':''));

      await p.evaluate(async()=>{
        window.modeloParaPrueba=(await import('./vista-previa.js')).modeloActual;
        const {mostrar}=await import('./vistas.js');mostrar('vista');
        document.getElementById('vista-modo-emulador').click();
      });
      await p.evaluate(async()=>{
        const bytes=await (await fetch('./fixture.apk')).arrayBuffer();
        await PREVIA_PANEL.abrirApkSoltada(new File([bytes],'contador.apk',{type:'application/vnd.android.package-archive'}));
      });
      const canvas=p.locator('#vista-previa'), selector=p.locator('#vista-pantalla-tamano');
      const ancho=p.locator('#vista-pantalla-ancho'), alto=p.locator('#vista-pantalla-alto');
      const check=async()=>p.evaluate(()=>{
        const {sesion,instanciasSesion}=PREVIA_PANEL.estado(), c=document.querySelector('#vista-previa');
        const m=modeloParaPrueba();
        const text=(m?.raiz?.hijos??[]).map(n=>n.textoDinamico??n.texto);
        return {sesion,instanciasSesion,text, invitado:m?.pantalla,proyeccion:c.__modeloPintado?.pantalla};
      });
      await p.evaluate(async()=>{
        const n=modeloParaPrueba().raiz.hijos.find(n=>/^(?:PULSAR|SUMAR)$/i.test(n.textoDinamico??n.texto));
        if (!n?.idRef) throw Error('Expected the authored counter action');
        await PREVIA_PANEL.pulsar(n.idRef);
      });
      await p.waitForFunction(()=>modeloParaPrueba()?.raiz?.hijos?.some(n=>n.textoDinamico==='1'));
      const a=await check(); assert.equal(a.instanciasSesion,1); assert.ok(a.invitado?.ancho);
      assert.deepEqual(await selector.locator('option').evaluateAll(opts=>opts.map(o=>o.value)),
        ['360x640','411x823','personalizado']);
      assert.equal(await selector.getAttribute('aria-describedby'),'vista-pantalla-ayuda');
      await selector.selectOption('411x823');
      assert.equal(await p.locator('#previa-pantalla-tamano').inputValue(),'411x823');
      const grande=await check(); assert.equal(grande.proyeccion.ancho,411); assert.equal(grande.proyeccion.alto,823);
      assert.deepEqual(grande.invitado,a.invitado); assert.equal(grande.sesion,a.sesion);
      await selector.selectOption('personalizado');
      for (const [campo,v] of [[ancho,'199'],[ancho,'300'],[alto,'450']]) {
        await campo.fill(v); await campo.dispatchEvent('change');
        if(v==='199') {
          assert.equal(await campo.getAttribute('aria-invalid'),'true');
          assert.deepEqual(await check(),grande);
        }
      }
      assert.equal(await ancho.getAttribute('aria-invalid'),null);
      assert.equal(await p.locator('#previa-pantalla-ancho').inputValue(),'300');
      assert.equal(await p.locator('#previa-pantalla-alto').inputValue(),'450');
      const nueva=await check(); assert.equal(nueva.proyeccion.ancho,300); assert.equal(nueva.proyeccion.alto,450);
      assert.deepEqual(nueva.invitado,a.invitado); assert.equal(nueva.sesion,a.sesion);
      const pos=await canvas.evaluate(async c=>{
        const {rectsEscalados}=await import('./vista-previa.js');
        const m=c.__modeloPintado,{ancho,alto}=c.__espacio;
        const n=m.raiz.hijos.find(n=>/^(?:PULSAR|SUMAR)$/i.test(n.textoDinamico??n.texto));
        const r=rectsEscalados(m,ancho,alto).find(v=>v.idRef===n.idRef);
        const b=c.getBoundingClientRect();
        return {x:b.left+(r.x+r.ancho/2)*b.width/ancho,y:b.top+(r.y+r.alto/2+(c.__bajada||0))*b.height/alto};
      });
      if(touch) await p.touchscreen.tap(pos.x,pos.y);
      else await p.mouse.click(pos.x,pos.y);
      await p.waitForFunction(()=>modeloParaPrueba()?.raiz?.hijos?.some(n=>n.textoDinamico==='2'));
      const despues=await check(); assert.equal(despues.sesion,a.sesion);assert.equal(despues.instanciasSesion,1);
      assert.equal(await p.locator('iframe').count(),0);
      const expandir=p.locator('#vista-pantalla-completa');
      if(touch) await expandir.tap(); else await expandir.press('Enter');
      await p.waitForFunction(()=>document.documentElement.classList.contains('modo-telefono'));
      const amplia=await check();
      assert.equal(amplia.sesion,a.sesion); assert.equal(amplia.instanciasSesion,1);
      if(touch) assert.equal(await p.evaluate(()=>!!document.fullscreenElement),false);
      else await p.waitForFunction(()=>!!document.fullscreenElement);
      if(touch) await p.keyboard.press('Escape');
      else await p.locator('#telefono-salir').press('Enter');
      await p.waitForFunction(()=>!document.documentElement.classList.contains('modo-telefono')&&!document.fullscreenElement);
      assert.deepEqual(await check(),despues);
      assert.equal(await p.evaluate(()=>workerAndroid),1);
      await p.reload();
      assert.equal(await p.locator('#vista-pantalla-tamano').inputValue(),'personalizado');
      assert.equal(await p.locator('#vista-pantalla-ancho').inputValue(),'300');
      assert.equal(await p.locator('#vista-pantalla-alto').inputValue(),'450');
      console.log('STUDIO_FRAME_SIZE_SAME_GUEST_SESSION_AND_POINTER_OK touch='+touch);
      assert.deepEqual(errors,[]);
      await ctx.close();
    }
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
