import contextlib, pathlib, subprocess, json, urllib.request, urllib.error, time, base64, os, tempfile
# Ejecutar sobre el sitio empaquetado, no el servidor de desarrollo.
# Las fixtures se generan con TestSesionIntercambiaMetodoExactoEnSegundoDex.
root=pathlib.Path(os.environ.get('APKC_EXACT_LOG_DIR',tempfile.mkdtemp(prefix='apkc-exacto-'))).resolve()
root.mkdir(parents=True,exist_ok=True)
site=pathlib.Path(os.environ['SITIO_DIR']).resolve()
fixtures=pathlib.Path(os.environ['APKC_EXACT_MULTIDEX_FIXTURES']).resolve()
firefox=os.environ['FIREFOX_BIN']; driver=os.environ['GECKODRIVER']
server_port=int(os.environ.get('SITIO_SERVIDOR_PORT','18921'))
driver_port=int(os.environ.get('GECKODRIVER_PORT','18922'))
script_dir=pathlib.Path(__file__).resolve().parent
for archivo in ('start.apk','main.dex','modified.dex','adjacent.dex'):
 assert (fixtures/archivo).is_file(),archivo
server=subprocess.Popen(['node',str(script_dir/'servidor-estatico.js'),str(server_port)],env={**os.environ,'SITIO_DIR':str(site)},stdout=open(root/'exact-method-studio-adversarial-server.log','w'),stderr=subprocess.STDOUT)
g=subprocess.Popen([driver,'--host','127.0.0.1','--port',str(driver_port)],stdout=open(root/'exact-method-studio-adversarial-gecko.log','w'),stderr=subprocess.STDOUT)
opener=urllib.request.build_opener(urllib.request.ProxyHandler({})); S=None
def wd(method,path,body=None):
 req=urllib.request.Request(f'http://127.0.0.1:{driver_port}'+path,data=None if body is None else json.dumps(body).encode(),headers={'Content-Type':'application/json'},method=method)
 try:
  with opener.open(req,timeout=100) as r:return json.load(r).get('value')
 except urllib.error.HTTPError as e:raise Exception(e.read().decode())
def js(code,args=[]):return wd('POST',S+'/execute/sync',{'script':code,'args':args})
def wait(code,sec=45):
 end=time.monotonic()+sec
 while time.monotonic()<end:
  try:
   x=js(code)
   if x:return x
  except Exception:pass
  time.sleep(.15)
 raise AssertionError(code)
def elem(sel):return wd('POST',S+'/element',{'using':'css selector','value':sel})['element-6066-11e4-a52e-4f735466cecf']
def click(sel):wd('POST',S+'/element/'+elem(sel)+'/click',{})
def value(sel,v):wd('POST',S+'/element/'+elem(sel)+'/value',{'text':v})
def st():return js("return {sesion:PREVIA_PANEL.idSesion(),instancias:PREVIA_PANEL.estado().instanciasSesion,paquete:PREVIA_PANEL.modeloCrudo()?.paquete,guion:PREVIA_PANEL.estado().guion}")
def counter(n):return wait("const m=PREVIA_PANEL.modeloCrudo();let t=null;const go=x=>{if(!x)return;if(x.id==='id/total')t=x.textoDinamico??x.texto;for(const c of x.hijos||[])go(c)};go(m?.raiz);return t==='Pulsos: "+str(n)+"'?t:null")
def pointer(p):
 wd('POST',S+'/actions',{'actions':[{'type':'pointer','id':'exact-studio','parameters':{'pointerType':'mouse'},'actions':[{'type':'pointerMove','x':round(p['x']),'y':round(p['y']),'duration':0},{'type':'pointerDown','button':0},{'type':'pointerUp','button':0}]}]})
def tap():
 p=js("""return (async()=>{const c=document.getElementById('vista-previa'),b=c.getBoundingClientRect(),e=c.__espacio,v=await import('./vista-previa.js');const r=v.rectsEscalados(c.__modeloPintado,e.ancho,e.alto).find(x=>x.id==='id/pulsar');return {x:b.left+(r.x+r.ancho/2)*b.width/e.ancho,y:b.top+(r.y+r.alto/2+(c.__bajada||0))*b.height/e.alto}})()""")
 pointer(p)
def upload(name):
 p=js("const b=document.getElementById('archivoMetodoExacto-vista').getBoundingClientRect();return {x:b.left+Math.min(45,b.width/2),y:b.top+b.height/2}")
 pointer(p)
 value('#archivoMetodoExacto-vista',str(fixtures/name))
 wait("return !document.getElementById('estadoMetodosExactos-vista').textContent.includes('Leyendo')")
def open_picker():
 wait("return !document.getElementById('metodoExacto-vista').disabled")
 click('#metodoExacto-vista');wait("return document.getElementById('dialogoMetodoExacto-vista').open")
def choose(name):
 open_picker();upload(name)
 value('#buscarMetodoExacto-vista','diez')
 wait("return document.querySelectorAll('#elegirMetodoExacto-vista option').length===2")
 value('#elegirMetodoExacto-vista','\ue015')
 wait("return document.getElementById('firmaMetodoExacto-vista').value==='Lcom/hola/contador/Aux;/diez()I'")
 assert js("return document.getElementById('aplicarMetodoExacto-vista').disabled")
 click('#propioMetodoExacto-vista');wait("return !document.getElementById('aplicarMetodoExacto-vista').disabled")
try:
 for i in range(30):
  try:wd('GET','/status');break
  except:time.sleep(.2)
 sess=wd('POST','/session',{'capabilities':{'alwaysMatch':{'browserName':'firefox','strictFileInteractability':False,'moz:firefoxOptions':{'binary':firefox,'args':['-headless'],'prefs':{'network.proxy.type':0}}}}})
 S='/session/'+sess['sessionId']; print("BROWSER",sess['capabilities']['browserVersion'],flush=True)
 wd('POST',S+'/window/rect',{'width':1440,'height':950})
 wd('POST',S+'/url',{'url':f'http://127.0.0.1:{server_port}/'})
 wait("return crossOriginIsolated && navigator.serviceWorker.controller && window.PREVIA_PANEL && document.getElementById('metodoExacto-vista')")
 print("SW_CSP",js("return {isolated:crossOriginIsolated,sw:!!navigator.serviceWorker.controller,csp:document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]')?.content.includes('require-trusted-types-for')}"),flush=True)
 js("""window.wire=[];window.redAjena=[];const externo=u=>{try{const x=new URL(u,location.href);if(['http:','https:','ws:','wss:'].includes(x.protocol)&&x.host!==location.host)redAjena.push(x.href)}catch{}};const f=window.fetch;window.fetch=function(u,...a){externo(u?.url??u);return f.call(this,u,...a)};const ws=window.WebSocket;window.WebSocket=class extends ws{constructor(u,...a){externo(u);super(u,...a)}};const post=Worker.prototype.postMessage;Worker.prototype.postMessage=function(m,...a){if(m?.tipo?.startsWith('metodo-exacto'))wire.push({tipo:m.tipo,sesion:m.sesion,instancia:m.instancia,bytes:m.datos?.byteLength??0});return post.call(this,m,...a)};return true""")
 assert js("return document.getElementById('metodoExacto-vista').disabled")
 value('#abrir-paquete-emulador',str(fixtures/'start.apk'))
 wait("return PREVIA_PANEL.modeloCrudo()?.paquete==='com.hola.contador'")
 click('.pestana-vista[data-vista="vista"]');click('#vista-modo-emulador')
 wait("const c=document.getElementById('vista-previa');return c?.offsetParent&&c.__espacio&&document.body.dataset.vista==='vista'")
 print('START',counter(0),flush=True);tap();counter(1)
 session=st();print('BASE',session,flush=True)
 open_picker();upload('main.dex');assert js("return document.getElementById('aplicarMetodoExacto-vista').disabled");click('#cancelarMetodoExacto-vista')
 assert js("return wire.length")==0
 # Same target signature but another method is changed: require runtime rejection,
 # not a synthetic UI-only denial.
 choose('adjacent.dex');click('#aplicarMetodoExacto-vista')
 wait("return wire.length===1 && !document.getElementById('metodoExacto-vista').disabled")
 assert js("return document.getElementById('deshacerMetodoExacto-vista').disabled")
 counter(1);assert st()['sesion']==session['sesion'] and st()['instancias']==1
 print('ADJACENT_REJECTED',st(),flush=True)
 choose('modified.dex');click('#aplicarMetodoExacto-vista')
 wait("return !document.getElementById('deshacerMetodoExacto-vista').disabled")
 counter(1);tap();counter(6)
 print('SWAP',st(),flush=True)
 click('#deshacerMetodoExacto-vista');wait("return document.getElementById('deshacerMetodoExacto-vista').disabled")
 counter(6);tap();counter(7)
 print('UNDO',st(),flush=True)
 assert st()['sesion']==session['sesion'] and st()['instancias']==session['instancias']==1
 assert js("return wire.length===3&&wire[0].tipo==='metodo-exacto-local'&&wire[1].tipo==='metodo-exacto-local'&&wire[2].tipo==='metodo-exacto-deshacer'&&wire[2].bytes===0")
 print('WIRE',js('return wire'),flush=True)
 # Generic argv path is denied even when the live identity is correct.
 generic=js("return hospedador.ejecutar(['preview','--sesion',PREVIA_PANEL.idSesion(),'--deshacer-metodo-exacto-v1','com.hola.contador:Lcom/hola/contador/Aux;/diez()I'])")
 assert generic['tipo']=='error',generic
 counter(7)
 # Worker transport itself rejects wrong-session and wrong-instance attempts.
 invalid=js("return hospedador.metodoExactoLocal(hospedador.identidadWorker(),{tipo:'metodo-exacto-deshacer',sesion:'previa-invalid',instancia:1,paquete:'com.hola.contador',firma:'Lcom/hola/contador/Aux;/diez()I'})")
 assert invalid['codigo']==-1,invalid
 invalid2=js("return hospedador.metodoExactoLocal(hospedador.identidadWorker(),{tipo:'metodo-exacto-deshacer',sesion:PREVIA_PANEL.idSesion(),instancia:99,paquete:'com.hola.contador',firma:'Lcom/hola/contador/Aux;/diez()I'})")
 assert invalid2['codigo']==-1,invalid2
 counter(7);assert st()['sesion']==session['sesion'] and st()['instancias']==1
 assert js("return document.getElementById('deshacerMetodoExacto-vista').disabled")
 digest=js("return (async()=>{const b=await hospedador.bytes(PREVIA_PANEL.apkDePrevia());return [...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('')})()")
 import hashlib
 assert digest==hashlib.sha256((fixtures/'start.apk').read_bytes()).hexdigest(),digest
 print('GUARDS_REJECTED_APK_UNCHANGED',digest,flush=True)
 # Reopen APK: old revision must not become a replay in the next session.
 value('#abrir-paquete-emulador',str(fixtures/'start.apk'));counter(0)
 assert st()['sesion']!=session['sesion'] and js("return document.getElementById('deshacerMetodoExacto-vista').disabled")
 print('RESTART_NO_REPLAY',st(),flush=True)
 assert js("return redAjena.length===0 && performance.getEntriesByType('resource').every(e=>!/^https?:/.test(e.name)||new URL(e.name).host===location.host)")
 print('NO_EXTERNAL_NETWORK',flush=True)

 (root/'exact-method-studio-adversarial.png').write_bytes(base64.b64decode(wd('GET',S+'/screenshot')))
except Exception as e:
 print('FAIL',repr(e),flush=True)
 if S:
  try: print('STATE',st(),js("return {nota:document.getElementById('vista-previa-estado')?.textContent,form:document.getElementById('estadoMetodosExactos-vista')?.textContent,wire:window.wire,disabled:document.getElementById('metodoExacto-vista')?.disabled}"),flush=True)
  except Exception: pass
  try: (root/'exact-method-studio-adversarial-fail.png').write_bytes(base64.b64decode(wd('GET',S+'/screenshot')))
  except Exception: pass
 raise
finally:
 if S:
  with contextlib.suppress(Exception):wd('DELETE',S)
 g.terminate();server.terminate()
