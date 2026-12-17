/* Host-only test; pass a packaged site and a disposable authored Back APK. */
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const http=require('node:http'), {chromium}=require('playwright');
const [siteArg,fixture]=process.argv.slice(2);
const site=fs.realpathSync(siteArg),prefix='/apkc-studio/';
const apk=fs.readFileSync(fixture);
assert(apk.length>8 && apk.length<8192);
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
      const p=await ctx.newPage(), errors=[];
      p.on('pageerror',e=>errors.push(String(e)));
      await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
      await p.goto(origin);
      const details=p.locator('#previa-compartida-experimental');
      assert.equal(await details.getAttribute('hidden'),'');
      await p.goto(origin+'?superficie-compartida=1'+(touch?'&fullscreen-fallback=1':''));
      await p.waitForFunction(()=>!document.getElementById('previa-compartida-experimental').hidden);
      await p.evaluate(async()=>{
        const {mostrar}=await import('./vistas.js');mostrar('vista');
        document.getElementById('vista-modo-emulador').click();
        const {hospedador}=await import('./pestana.js');
        const bytes=new Uint8Array(await (await fetch('./fixture.apk')).arrayBuffer());
        const result=await hospedador.escribir('/sdk/ultimo.apk',bytes);
        if(result.tipo==='error')throw Error(result.error);
        window.__hiddenOldPanel=document.getElementById('vista-previa');
      });
      const click=async l=>touch?l.tap():l.click();
      await click(details.locator('summary'));
      await click(details.getByRole('button',{name:'Abrir APK',exact:true}));
      const canvas=details.getByRole('img',{name:'Pantalla Android compartida'}).or(details.locator('canvas'));
      await canvas.waitFor({state:'visible',timeout:45000});
      await p.waitForFunction(()=>document.getElementById('previa-compartida-montaje').textContent.includes('Android en ejecución'));
      const actual=await canvas.evaluate(c=>c.toDataURL());
      assert.equal(await details.locator('iframe').count(),0);
      const expandir=details.getByRole('button',{name:'Pantalla completa',exact:true});
      const reducir=details.getByRole('button',{name:'Salir de pantalla completa',exact:true});
      await click(expandir);
      await reducir.waitFor({state:'visible'});
      assert.equal(await reducir.getAttribute('aria-pressed'),'true');
      assert.equal(await p.evaluate(touch=>{
        const panel=document.querySelector('#previa-compartida-montaje>section');
        return touch?panel.classList.contains('apkc-superficie-expandida'):
          document.fullscreenElement===panel;
      },touch),true);
      if(touch) await p.keyboard.press('Escape'); else await click(reducir);
      await expandir.waitFor({state:'visible'});
      assert.equal(await expandir.getAttribute('aria-pressed'),'false');
      await p.waitForFunction(expected=>document.querySelector('#previa-compartida-montaje canvas').toDataURL()===expected,actual);

      assert.equal(await p.evaluate(()=>document.getElementById('vista-previa')===window.__hiddenOldPanel),true);
      await click(details.locator('summary'));
      assert(!(await canvas.isVisible()));
      await click(details.locator('summary'));
      await p.waitForFunction(expected=>document.querySelector('#previa-compartida-montaje canvas').toDataURL()===expected,actual);
      await click(details.getByRole('button',{name:'Cerrar Android',exact:true}));
      await canvas.waitFor({state:'hidden'});
      assert.equal(await p.evaluate(async()=>(await (await import('./pestana.js')).hospedador.cerrarSesion()).cerrada),false);
      assert.deepEqual(errors,[]);
      console.log('APKC_STUDIO_OPT_IN_SHARED_PANEL_FULLSCREEN_HIDE_REVEAL_CLOSE_OK touch='+touch);
      await ctx.close();
    }
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
