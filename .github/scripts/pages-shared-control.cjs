const {chromium,devices}=require('playwright'),assert=require('node:assert/strict');
const url=process.argv[2], zip=process.env.SDK_ZIP;
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,args:['--no-sandbox']});
try {
for(const touch of [false,true]){
  const context=await browser.newContext(touch?devices['Pixel 5']:{viewport:{width:1440,height:1000}});
  const p=await context.newPage();
  const errors=[]; p.on('pageerror',e=>errors.push(String(e)));
  const act=async s=>{const x=typeof s==='string'?p.locator(s):s; return touch?x.tap():x.click()};
  await p.goto(url);
  await p.waitForFunction(()=>Boolean(window.LAUNCHER) && crossOriginIsolated);
  const api=await p.locator('#api-version').evaluate(e=>[...e.options].filter(o=>!o.disabled).map(o=>o.value));
  assert(api.includes('34'));
  await p.locator('#api-version').selectOption('34');
  await p.locator('#plantilla').selectOption('contador');
  await act('#crear-proyecto');
  await p.waitForFunction(()=>/proyecto creado/i.test(document.querySelector('#estado-crear').textContent));
  // The ZIP goes through the real file input. The compiler remains entirely inside this browser.
  await act('#alternar-panel');
  await act('#detalle-sdk summary');
  await p.locator('#android-jar').setInputFiles(zip);
  await act('#usar-android-jar');
  await p.waitForFunction(()=>/34 verificada por huella/i.test(document.querySelector('#estado-jar').textContent),undefined,{timeout:45000});
  const sha=await p.evaluate(async()=>{
    const { hospedador }=await import('./pestana.js');
    const j=await hospedador.bytes('/sdk/android.jar');
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',j))].map(b=>b.toString(16).padStart(2,'0')).join('');
  });
  assert.equal(sha,'6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad');
  await act('#compilar-debug');
  await p.waitForFunction(()=>/v2.*ok/i.test(document.querySelector('#estado-verificacion').textContent),undefined,{timeout:60000});
  const apk=await p.evaluate(async()=>{
    const {hospedador}=await import('./pestana.js');
    const apk=await hospedador.bytes('/proyecto/build/app.apk');
    return {n:apk?.length,zip:[...apk.slice(0,4)]};
  });
  assert.deepEqual(apk.zip,[80,75,3,4]);
  assert.ok(apk.n>4000);

  const vista=p.locator('button[data-vista="vista"]:visible').first();
  await act(vista);
  assert.equal(await p.locator('#vista-modo-emulador, #vista-layout-canvas, #vista-seleccionar-en-emulador').count(),0);
  await p.evaluate(async()=>{window.__testModelo=(await import('./vista-previa.js')).modeloActual;});
  await p.evaluate(async()=>{
    window.__testPanel=(await import('./pestana.js')).PREVIA_PANEL;
  });
  await p.waitForFunction(()=> Boolean(window.__testPanel?.tieneSesion()) &&
    JSON.stringify(window.__testModelo()).includes('Pulsos: 0') && Boolean(document.querySelector('#vista-previa').__espacio),null,{timeout:60000});
  assert.equal(await p.locator('iframe').count(),0);
  const press=async n=>{
    const c=await p.evaluate(async()=>{
      const pp=await import('./previa-panel.js'),vp=await import('./vista-previa.js');
      const l=document.querySelector('#vista-previa');l.scrollIntoView({block:'center'});
      const caja=l.getBoundingClientRect(),ctx=document.createElement('canvas').getContext('2d');
      const e=l.__espacio, escalado=pp.modeloParaFramebuffer(vp.modeloActual(),360,640);
      const modelo=vp.modeloConLineas(ctx,vp.modeloConEjecucion(escalado),e.ancho,e.alto);
      const rects=vp.rectsEscalados(modelo,e.ancho,e.alto,null,Number(l.dataset.desplazamiento||0));
      const r=rects.find(r=>r.id==='id/pulsar'||r.idRef==='id/pulsar'||r.nodo?.texto?.trim().toLowerCase()==='pulsar');
      if(!r) throw Error(JSON.stringify(rects.map(x=>[x.id,x.idRef,x.nodo?.texto])));
      const x=caja.left+(r.x+r.ancho/2)*caja.width/e.ancho,y=caja.top+(r.y+r.alto/2+(l.__bajada||0))*caja.height/e.alto;
      return {x,y,hit:document.elementFromPoint(x,y)?.id};
    });
    assert.equal(c.hit,'vista-previa');
    if(touch) await p.touchscreen.tap(c.x,c.y); else await p.mouse.click(c.x,c.y);
    await p.waitForFunction(n=>JSON.stringify(window.__testModelo()).includes('Pulsos: '+n),n);
  };
  await press(1);
  const before=await p.evaluate(()=>{
    const {sesion,instanciasSesion}=window.__testPanel.estado();
    return [sesion,instanciasSesion];
  });
  assert(before[0] && Number.isFinite(before[1]),JSON.stringify(before));

  const enter=p.locator('#vista-pantalla-completa');
  assert.equal(await enter.count(),1);
  assert.equal(await enter.getAttribute('title'),'Expandir el emulador a toda la ventana');
  const module=await p.evaluate(async()=>typeof (await import('./shared-emulator.mjs')).mountEmulatorControls);
  assert.equal(module,'function');
  if(!touch) await enter.focus();
  await act(enter);
  await p.waitForFunction(()=>document.documentElement.classList.contains('modo-telefono') && !!document.fullscreenElement);
  assert(await p.evaluate(()=>JSON.stringify(window.__testModelo()).includes('Pulsos: 1')));
  await act('#telefono-salir');
  await p.waitForFunction(()=>!document.documentElement.classList.contains('modo-telefono') && !document.fullscreenElement);
  if(!touch) assert.equal(await p.evaluate(()=>document.activeElement.id),'vista-pantalla-completa');
  await press(2);
  const after=await p.evaluate(()=>{
    const {sesion,instanciasSesion}=window.__testPanel.estado();
    return [sesion,instanciasSesion];
  });
  assert.deepEqual(after,before);
  assert.deepEqual(errors,[]);
  console.log('PAGES_STUDIO_SHARED_FULLSCREEN_CONTADOR_SAME_SESSION_OK',touch?'touch':'desktop');
  await context.close();
}
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
