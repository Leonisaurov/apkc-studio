#!/usr/bin/env python3
"""Validate real Contador visual edits against the packaged Studio site and matching WASM.

Pass packaged site dir, Chromium headless executable and verified Google API34 jar.
Append red to verify the previous behaviour against an unpatched site.
"""
import http.server,pathlib,threading,time,functools,sys
from playwright.sync_api import sync_playwright
site, chrome, jar = sys.argv[1:4]
class H(http.server.SimpleHTTPRequestHandler):
 def do_GET(self):
  self.path=self.path.removeprefix('/apkc-studio')
  super().do_GET()
 def log_message(self,*a):pass
with http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=site)) as h,sync_playwright() as p:
 threading.Thread(target=h.serve_forever,daemon=True).start()
 b=p.chromium.launch(executable_path=chrome,args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'])
 ctx=b.new_context(viewport={'width':1500,'height':1000}); page=ctx.new_page(); page.on("pageerror",lambda e:print("PAGE:",str(e),flush=True));page.on("dialog",lambda d:d.accept());page.goto(f'http://127.0.0.1:{h.server_port}/apkc-studio/')
 def poll(x,sec=50):
  stop=time.monotonic()+sec
  while time.monotonic()<stop:
   try:
    v=page.evaluate(x)
    if v:return v
   except Exception as e:
    if 'destroyed' not in str(e):raise
   time.sleep(.06)
  print('debug',page.evaluate("()=>Object.fromEntries(['estado-jar','estado-crear','estado-pestana','previa-render-estado','fichero-abierto','previa-editar-estado','hotswap-firma'].map(x=>[x,document.getElementById(x)?.value||document.getElementById(x)?.textContent]))"),flush=True)
  raise TimeoutError(x)
 poll("()=>!!window.PREVIA_PANEL && !!navigator.serviceWorker.controller")
 page.locator('button[data-vista=crear]:visible').first.click()
 page.locator('#plantilla').select_option('contador')
 page.locator('#crear-proyecto').click()
 poll("()=>/proyecto creado/.test(document.querySelector('#estado-crear').textContent)")
 page.locator('#android-jar').set_input_files(jar)
 page.evaluate("()=>document.querySelector('#usar-android-jar').click()")
 poll("()=>/27092450|listo|guardado|verificad[oa]/i.test(document.querySelector('#estado-jar').textContent)")
 page.locator('#alternar-panel').click()
 page.evaluate("()=>document.querySelector('#compilar-debug').click()")
 poll("async()=>{const {modeloActual}=await import('./vista-previa.js');return !!modeloActual()?.ejecucion;}",95)
 page.locator('#previa-modo-emulador').click()
 current = """async()=>{const m=(await import('./vista-previa.js')).modeloActual();const flatten=n=>n?[n,...(n.hijos||[]).flatMap(flatten)]:[];
 const nodes=flatten(m?.raiz); const total=nodes.find(n=>n.id==='id/total');const button=nodes.find(n=>n.id==='id/pulsar');
 const canvas=document.getElementById('previa-lateral-canvas');
 return {total: total?.textoDinamico??total?.texto,button:button?.idRef, session:PREVIA_PANEL.idSesion(), rgb:[...canvas.getContext('2d').getImageData(0,0,1,1).data], render:m?.ejecucion?.intercambios};
 }"""
 a=page.evaluate(current); print("initial",a,flush=True)
 assert a['button']
 for n in range(1,3):
  page.evaluate("(id)=>PREVIA_PANEL.pulsar(id)",a['button'])
  assert page.evaluate(current)['total']==f'Pulsos: {n}'
 a=page.evaluate(current)
 page.evaluate("async()=>{await (await import('./pestana.js')).abrir('/proyecto/res/layout/main.xml');}")
 page.locator('#previa-modo-editar').click()
 poll("()=>!!PREVIA_PANEL.modeloVivo()?.raiz")
 page.locator('#previa-vivo-canvas').click(position={'x':170,'y':340})
 field=page.locator('#previa-propiedades-campos [data-propiedad="android:background"]')
 field.fill('#680080')
 field.press('Enter')
 poll("()=>document.querySelector('#codigo').value.includes('#680080')")
 page.locator('#previa-modo-emulador').click()
 page.evaluate("()=>{document.querySelector('#hotswap-compilar').checked=true;document.querySelector('#compilar-debug').click()}")
 note = poll("()=>{const t=document.querySelector('#estado-pestana').textContent;return /intercambiar en caliente: abre|intercambio en caliente: abre|Recursos actualizados|No se aplicaron recursos|No se pudieron actualizar/.test(t)?t:null}",70)
 print("result",note,page.evaluate(current),flush=True)
 if 'red' in sys.argv:
  assert 'abre un .java' in note and page.evaluate(current)==a
  raise SystemExit
 def assert_state(expected_color,count):
  curr=page.evaluate(current)
  assert curr['total']==f'Pulsos: {count}',curr
  assert curr['session']==a['session'],curr
  assert curr['rgb']==expected_color,curr
  assert not curr['render'],curr
 assert_state([104,0,128,255],2)
 def build_hot(result):
  assert page.evaluate("async()=> (await (await import('./pestana.js')).compilarDebug())?.codigo")==0
  return poll("()=>{const t=document.querySelector('#estado-pestana').textContent;return "+result+".test(t)?t:null}",70)
 for acc,rgb,contenido in [('deshacer',[255,255,255,255],False),('rehacer',[104,0,128,255],True)]:
  page.locator('#previa-modo-editar').click()
  page.locator('#previa-editar-'+acc).click()
  assert page.evaluate("()=>document.querySelector('#codigo').value.includes('#680080')")==contenido
  page.locator('#previa-modo-emulador').click()
  build_hot('/^Recursos actualizados/')
  assert_state(rgb,2)
  print(acc,page.evaluate(current),flush=True)
 residuos=page.evaluate("async()=>{const {hospedador}=await import('./pestana.js');return (await hospedador.arbol()).nodos.filter(n=>n.ruta.includes('.previa-recursos-'));}")
 assert not residuos,residuos
 await_java="""async()=>{const p=await import('./pestana.js');const {nodos}=await p.hospedador.arbol();const {ruta}=nodos.find(n=>n.ruta.endsWith('/MainActivity.java'));await p.abrir(ruta);const original=p.EDITOR.texto();const at=original.indexOf('pulsos = pulsos + 1;');if(at<0)return false; p.EDITOR.cambiar(at,at+'pulsos = pulsos + 1;'.length,'pulsos = pulsos + 7;'); await p.guardar(); await p.abrir('/proyecto/res/layout/main.xml');return true;}"""
 assert page.evaluate(await_java) is True
 print(build_hot('/^No se aplicaron recursos/'),flush=True)
 assert_state([104,0,128,255],2)
 page.evaluate("(id)=>PREVIA_PANEL.pulsar(id)",a['button'])
 assert_state([104,0,128,255],3)
 print("STUDIO_RESOURCE_ONLY_EDIT_UNDO_REDO_SAME_SESSION_AND_CODE_CHANGE_REJECTION_OK",flush=True)
