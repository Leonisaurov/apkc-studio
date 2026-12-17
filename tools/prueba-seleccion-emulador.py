#!/usr/bin/env python3
"""Test the standalone emulator and designer stay separate without losing the live app.

Args: packaged Studio site, Chromium headless executable, verified SDK JAR.
Optional fourth argument: overlay checkout for the deployed Studio sources.
Uses the built-in synthetic Counter. No APKs are downloaded or published.
"""
import http.server,pathlib,threading,time,functools,sys
from playwright.sync_api import sync_playwright
site, chrome, jar = sys.argv[1:4]
checkout=pathlib.Path(sys.argv[4]).resolve() if len(sys.argv)>4 else None
class H(http.server.SimpleHTTPRequestHandler):
 def do_GET(self):
  self.path=self.path.removeprefix('/apkc-studio')
  if self.path=='/': self.path='/index.html'
  super().do_GET()
 def translate_path(self, url):
  result=pathlib.Path(super().translate_path(url))
  if checkout:
   candidate=checkout/result.relative_to(pathlib.Path(site).resolve())
   if candidate.is_file(): return str(candidate)
  return str(result)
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
  print('debug',page.evaluate("()=>Object.fromEntries(['estado-jar','estado-crear','estado-pestana','previa-render-estado','fichero-abierto','previa-editar-estado','previa-seleccion-runtime-estado','hotswap-firma'].map(x=>[x,document.getElementById(x)?.value||document.getElementById(x)?.textContent]))"),flush=True)
  raise TimeoutError(x)
 poll("()=>!!window.PREVIA_PANEL && !!navigator.serviceWorker.controller")
 page.locator('button[data-vista=crear]:visible').first.click()
 page.locator('#plantilla').select_option('contador')
 page.locator('#crear-proyecto').click()
 poll("()=>/proyecto creado/.test(document.querySelector('#estado-crear').textContent)")
 page.locator('#android-jar').set_input_files(jar)
 page.evaluate("()=>document.querySelector('#usar-android-jar').click()")
 poll("()=>document.querySelector('#sdk-badge')?.hidden===false")
 page.locator('#alternar-panel').click()
 page.evaluate("()=>document.querySelector('#compilar-debug').click()")
 poll("async()=>{const {modeloActual}=await import('./vista-previa.js');return !!modeloActual()?.ejecucion;}",95)
 page.locator('#previa-modo-emulador').click()
 current = """async()=>{const m=(await import('./vista-previa.js')).modeloActual();const flatten=n=>n?[n,...(n.hijos||[]).flatMap(flatten)]:[];
 const nodes=flatten(m?.raiz); const total=nodes.find(n=>n.id==='id/total');const button=nodes.find(n=>n.id==='id/pulsar');
 const canvas=document.getElementById('previa-lateral-canvas');
 return {total: total?.textoDinamico??total?.texto,button:button?.idRef, bounds:button?.rect, width:button?.ancho, session:PREVIA_PANEL.idSesion(), rgb:[...canvas.getContext('2d').getImageData(0,0,1,1).data], render:m?.ejecucion?.intercambios};
 }"""
 a=page.evaluate(current); print("initial",a,flush=True)
 assert a['button']
 for n in range(1,3):
  page.evaluate("(id)=>PREVIA_PANEL.pulsar(id)",a['button'])
  assert page.evaluate(current)['total']==f'Pulsos: {n}'
 a=page.evaluate(current)

 # Start on the standalone Emulator while the Editor has selected its static preview.
 page.locator('#previa-modo-vivo').click()
 page.locator('button[data-vista=vista]:visible').first.click()
 assert page.locator('#vista-emulador').is_visible()
 assert page.locator('#vista [role=tab][aria-controls=vista-layout], #vista #previa-propiedades, #vista-layout, #vista-seleccionar-en-emulador, #previa-seleccionar-en-emulador').count()==0
 assert page.locator('#vista iframe').count()==0
 assert page.locator('#vista-atras').is_visible() and page.locator('#vista-reiniciar').is_visible()
 assert page.locator('#vista-pantalla-completa').is_visible()
 assert page.evaluate(current)['total']=='Pulsos: 2'
 assert page.evaluate(current)['session']==a['session']
 # Touch is app input, not a designer selection. The attached model is the same session.
 node="""async ({id, canvasId})=>{
 const canvas=document.getElementById(canvasId);
 const {rectsEscalados}=await import('./vista-previa.js');
 const {ancho,alto}=canvas.__espacio;
 const q=rectsEscalados(canvas.__modeloPintado,ancho,alto).find(n=>n.id===id);
 const b=canvas.getBoundingClientRect();
 return {x:b.left+(q.x+q.ancho/2)*b.width/ancho,y:b.top+(q.y+q.alto/2+(canvas.__decorArriba||0))*b.height/alto};}"""
 xy=page.evaluate(node,dict(id='id/pulsar',canvasId='vista-previa'))
 page.mouse.click(xy['x'],xy['y'])
 poll("async()=> (await import('./vista-previa.js')).modeloActual()?.raiz?.hijos?.find(n=>n.id==='id/total')?.textoDinamico==='Pulsos: 3'")
 assert page.evaluate(current)['session']==a['session']
 page.locator('button[data-vista=pestana]:visible').first.click()
 assert page.locator('#previa-modo-vivo').get_attribute('aria-selected')=='true'
 # Open the layout through the normal editor API; edit the static canvas.
 page.evaluate("async()=>await (await import('./pestana.js')).abrir('/proyecto/res/layout/main.xml')")
 poll("()=>PREVIA_PANEL.modeloVivo()?.raiz?.hijos?.find(n=>n.id==='id/pulsar')")
 page.locator('#previa-modo-editar').click()
 page.evaluate("()=>PREVIA_PANEL.seleccionar([1])")
 assert page.locator('#previa-vivo #previa-propiedades').is_visible()
 width=page.locator('#previa-propiedades-campos [data-propiedad="android:layout_width"]')
 assert width.input_value()=='wrap_content'
 width.fill('10dp'); width.press('Enter')
 poll("()=>document.querySelector('#codigo').value.includes('android:layout_width=\"10dp\"')")
 assert width.input_value()=='10dp'
 page.locator('#previa-editar-deshacer').click()
 assert width.input_value()=='wrap_content'
 page.locator('#previa-editar-rehacer').click()
 assert width.input_value()=='10dp'
 assert page.evaluate(current)['total']=='Pulsos: 3'
 assert page.evaluate(current)['session']==a['session']
 page.evaluate("()=>{document.querySelector('#hotswap-compilar').checked=true;}")
 assert page.evaluate("async()=> (await (await import('./pestana.js')).compilarDebug())?.codigo")==0
 assert page.evaluate("()=>document.querySelector('#estado-pestana').textContent").startswith('Recursos actualizados')
 page.locator('#previa-flotante-alternar').click()
 assert page.locator('#previa-flotante').is_visible()
 page.locator('button[data-vista=vista]:visible').first.click()
 assert page.locator('#previa-flotante').is_hidden()
 page.locator('#vista-previa').focus()
 page.keyboard.press('Delete')
 page.keyboard.press('Control+z')
 assert 'android:layout_width="10dp"' in page.evaluate("()=>EDITOR.texto()")
 actual=page.evaluate(current)
 assert actual['total']=='Pulsos: 3' and actual['session']==a['session'] and actual['bounds']['ancho']==10,actual
 assert page.locator('#vista-emulador').is_visible() and page.locator('#previa-vivo #previa-propiedades').is_hidden()
 print('STUDIO_EDITOR_PROPERTIES_AND_STANDALONE_EMULATOR_SEPARATED_SAME_GUEST',flush=True)
