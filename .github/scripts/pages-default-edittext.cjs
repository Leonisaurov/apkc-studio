/* Real guest EditText and button via the shared Emulator module, not a mocked preview.
 * Fixture: emulator-ui/laboratorio/pages/hosted-menu-fixture.sh <disposable-web> <new-output>
 * Usage: CHROME=... node .github/scripts/pages-default-edittext.cjs <packaged-site> <output>/edittext.apk
 */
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
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME||undefined,args:['--disable-background-networking']});
    for (const touch of [false,true]) {
      const ctx=await browser.newContext({
        viewport:{width:touch?390:1260,height:985}, hasTouch:touch,isMobile:touch,
      });
      await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
      await ctx.addInitScript(()=>{
        const proto=CanvasRenderingContext2D.prototype, fill=proto.fillText;
        window.inks=[];
        proto.fillText=function(s,x,y,...args){
          if(['vista-previa','previa-lateral-canvas'].includes(this.canvas.id)){
            const m=this.measureText(String(s)),t=this.getTransform();
            if(this.textAlign==='left'||this.textAlign==='start') x+=m.width/2;
            y+=(m.actualBoundingBoxDescent-m.actualBoundingBoxAscent)/2;
            inks.push([this.canvas.id,String(s),(t.a*x+t.c*y+t.e)/this.canvas.width,
                       (t.b*x+t.d*y+t.f)/this.canvas.height]);
            if(inks.length>5000) inks.shift();
          }
          return fill.call(this,s,x,y,...args);
        };
      });
      const p=await ctx.newPage(), errors=[];
      p.on('pageerror',e=>errors.push(String(e)));
      await p.goto(origin);
      await p.waitForFunction(()=>crossOriginIsolated&&!!window.PREVIA_PANEL);
      await p.evaluate(async()=>{
        const {mostrar}=await import('./vistas.js'); mostrar('vista');
        const bytes=await(await fetch('./fixture.apk')).arrayBuffer();
        await PREVIA_PANEL.abrirApkSoltada(new File([bytes],'edittext.apk',{type:'application/vnd.android.package-archive'}));
      });
      const session=await p.evaluate(()=>PREVIA_PANEL.idSesion());
      const field=p.locator('.previa-campo-texto');
      let editado;
      for (const id of touch?['vista-previa']:['vista-previa','previa-lateral-canvas']) {
        const side=id==='previa-lateral-canvas';
        if(side){
          await p.evaluate(async()=>{const {mostrar}=await import('./vistas.js'); mostrar('pestana');});
          await p.locator('#previa-modo-emulador').click();
        }
        const canvas=p.locator('#'+id);
        const tap=async (label,button)=>{
          const pt=await (await p.waitForFunction(([id,label])=>
            [...inks].reverse().find(a=>a[0]===id&&a[1]===label),[id,label])).jsonValue();
          const box=await canvas.boundingBox(), x=box.x+box.width*pt[2], y=box.y+box.height*pt[3];
          if(touch&&!button) await p.touchscreen.tap(x,y); else await p.mouse.click(x,y,{button:button||"left"});
          return [x,y];
        };
        // A right/middle click, including an attached mouse in a mobile
        // viewport, must not activate the real Android guest callback.
        const textoBoton=side?await (await p.waitForFunction(id=>
          [...inks].reverse().find(a=>a[0]===id&&/^RECEIVED /i.test(a[1]))?.[1],id)).jsonValue():"SEARCH";
        const pulsosAntes=await p.evaluate(()=>PREVIA_PANEL.estado().pulsos);
        for(const button of ["right","middle"]){
          await tap(textoBoton,button);
          assert.deepEqual(await p.evaluate(()=>PREVIA_PANEL.estado().pulsos),pulsosAntes,
            JSON.stringify({button,touch,id}));
          await p.waitForTimeout(250);
          assert.deepEqual(await p.evaluate(()=>PREVIA_PANEL.estado().pulsos),pulsosAntes);
          if(!side){
            const recibido=await p.evaluate(id=>inks.filter(a=>a[0]===id&&/^RECEIVED /i.test(a[1])).map(a=>a[1]),id);
            assert.deepEqual(recibido,[],JSON.stringify({button,touch,recibido}));
          }
        }
        const before=await canvas.evaluate(c=>{
          const r=c.__rectsPintados.find(r=>r.tipo==='EditText'), b=c.getBoundingClientRect();
          const sx=b.width/c.__espacio.ancho, sy=b.height/c.__espacio.alto;
          const x=b.left+r.x*sx, y=b.top+(r.y+c.__bajada)*sy;
          return {x,y,width:r.ancho*sx,height:r.campoEditable.alto*sy, tono:r.campoEditable.fondo};
        });
        const buttons=await p.getByRole('button').count();
        const inicial=side?editado:'Edit here';
        for(const button of ["right","middle"]){
          await tap(inicial,button);
          assert.equal(await field.isVisible(),false,JSON.stringify({button,touch,id}));
        }
        const [x,y]=await tap(inicial);
        await p.waitForFunction(()=>document.activeElement?.classList.contains('previa-campo-texto'));
        const box=await field.boundingBox();
        assert(box.x<=x&&x<box.x+box.width&&box.y<=y&&y<box.y+box.height);
        for(const k of ['x','y','width','height']) assert(Math.abs(box[k]-before[k])<0.51,JSON.stringify({box,before}));
        assert.equal(await p.getByRole('button').count(),buttons);
        const css=await field.evaluate(e=>{const s=getComputedStyle(e);return [s.backgroundColor,s.color,s.caretColor,s.borderTopWidth,s.animationName]});
        const rgb='rgb('+[1,3,5].map(i=>parseInt(before.tono.slice(i,i+2),16)).join(', ')+')';
        assert.equal(css[0],rgb);
        assert.equal(css[1],css[2]);
        assert.deepEqual(css.slice(3),['0px','none']);
        assert.equal(await field.inputValue(),inicial);
        const [inicio,fin]=await field.evaluate(e=>[e.selectionStart,e.selectionEnd]);
        assert(inicio===fin&&inicio>0&&inicio<inicial.length,JSON.stringify({inicio,fin,inicial,id,touch}));
        await p.keyboard.insertText('Q');
        const insertado=inicial.slice(0,inicio)+'Q'+inicial.slice(inicio);
        assert.equal(await field.inputValue(),insertado, 'Pointer activation must preserve guest text');
        if(side){
          await p.keyboard.press('Control+a');
          assert.deepEqual(await field.evaluate(e=>[e.selectionStart,e.selectionEnd]),[0,insertado.length]);
          await p.keyboard.type('xyz');
          await p.keyboard.press('ArrowLeft');
          await p.keyboard.insertText('Z');
          assert.equal(await field.inputValue(),'xyZz');
        }else {
          editado=insertado;
          await p.keyboard.press('Enter');
          assert(await field.isVisible(), 'Studio Enter must retain the active editor');
          assert.equal(await field.inputValue(),editado);
        }
        await field.dispatchEvent('compositionstart');
        await field.dispatchEvent('keydown',{key:'Enter',isComposing:true,keyCode:229});
        assert(await field.isVisible());
        await field.dispatchEvent('compositionend');
        if(side){
          await p.keyboard.press('Enter');
          await p.waitForFunction(()=>PREVIA_PANEL.campoTexto().textos['0x7f010001']==='xyZz');
          assert(await field.isVisible(), 'Studio Enter must retain the active editor');
          await p.keyboard.press('Control+a');
          await p.keyboard.type('tabcommit');
          await p.keyboard.press('Tab');
          await field.waitFor({state:'hidden'});
          await p.waitForFunction(id=>inks.some(a=>a[0]===id&&a[1]==='tabcommit'),id);
        }else{
          await tap('SEARCH');
          await p.waitForFunction(([id,esperado])=>inks.some(a=>a[0]===id&&a[1].toUpperCase()===esperado),[id,('RECEIVED '+editado).toUpperCase()]);
          await field.waitFor({state:'hidden'});
          if(touch){
            await tap(editado);
            await p.waitForFunction(()=>document.activeElement?.classList.contains('previa-campo-texto'));
            assert.equal(await field.inputValue(),editado);
            await p.keyboard.press('Control+a');
            assert.deepEqual(await field.evaluate(e=>[e.selectionStart,e.selectionEnd]),[0,editado.length]);
            await p.keyboard.type('outside');
            const b=await canvas.boundingBox();
            await p.touchscreen.tap(b.x+b.width*0.6,b.y+b.height*0.75);
            await field.waitFor({state:'hidden'});
            await p.waitForFunction(id=>inks.some(a=>a[0]===id&&a[1]==='outside'),id);
          }
        }
        assert.equal(await p.evaluate(()=>PREVIA_PANEL.idSesion()),session);
        console.log('Studio shared EditText',id,{touch});
      }
      const sinPuntero=await p.evaluate(async()=>{
        const {montarCampoEditable}=await import('./campo-editable.js');
        const input=document.createElement('input');document.body.append(input);
        const editor=montarCampoEditable(input,{activo:()=>!input.hidden});
        editor.abrir({valor:'ab😀c',etiqueta:'Control de teclado'});
        const r=[input.selectionStart,input.selectionEnd,document.activeElement===input];
        editor.cerrar();input.remove();return r;
      });
      assert.deepEqual(sinPuntero,[5,5,true]);
      assert.deepEqual(errors,[]);
      await ctx.close();
    }
  } finally {
    if(browser) await browser.close();
    await new Promise(r=>server.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
