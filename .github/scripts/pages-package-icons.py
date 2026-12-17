"""Verify Studio prior installs' icons on a finished Pages build, entirely local."""
import argparse
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("site", type=Path, help="Built site directory named apkc-studio")
p.add_argument("fixtures", type=Path, help="Generated TestEmitBrowserIconFixtures output")
p.add_argument("--chromium", help="Path to Chromium, if not managed by Playwright")
args = p.parse_args()
site = args.site.resolve(strict=True)
assert site.name == "apkc-studio"

class Server(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

with ThreadingHTTPServer(("127.0.0.1", 0), partial(Server, directory=site.parent)) as http:
    Thread(target=http.serve_forever, daemon=True).start()
    root = f"http://127.0.0.1:{http.server_port}/apkc-studio/"
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium,
            args=["--no-sandbox", "--disable-background-networking","--disable-dev-shm-usage","--js-flags=--liftoff-only"])
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        errors = []
        def filtrar(route):
            if route.request.url.startswith(root) and route.request.method == "GET":
                route.continue_()
            else:
                route.abort()
        context.route("**/*", filtrar)
        context.add_init_script(r'''{
          window.ultimoModeloIconos=null;
          const bien=Worker.prototype.postMessage;
          Worker.prototype.postMessage=function(m,...args){
            if(!this.medidorIconos){
              this.medidorIconos=true;
              this.addEventListener("message",({data})=>{
                for(const linea of (data?.consola||"").split("\n"))try{
                  const modelo=JSON.parse(linea);
                  if(modelo.paquete==="com.hola.listas"&&modelo.ejecucion&&modelo.raiz)
                    window.ultimoModeloIconos=modelo;
                }catch{}
              });
            }
            return bien.call(this,m,...args);
          };
        }''')
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(root)
        page.wait_for_function("crossOriginIsolated && Boolean(window.PREVIA_PANEL)")
        page.locator('button[data-vista="vista"]:visible').first.click()
        for i, nombre in enumerate(("org.fixture.a", "org.fixture.b", "org.fixture.c", "viewer"), 1):
            pagina = args.fixtures / f"{nombre}.apk"
            page.evaluate('''({bytes,nombre})=>window.PREVIA_PANEL.abrirApkSoltada(
              new File([Uint8Array.from(bytes)],nombre+'.apk'))''',
              {"bytes":list(pagina.read_bytes()), "nombre":nombre})
            page.wait_for_function('''async n=>{
              const {listar}=await import('./instaladas.js');
              const {apps}=await listar({hospedador:window.hospedador,sesion:'compartido'});
              return apps.length===n;
            }''', arg=i, timeout=45000)
        ver = r'''() => {
          const m=window.ultimoModeloIconos;
          if(m?.paquete!=='com.hola.listas'||!m.ejecucion)return null;
          const filas=m.raiz.hijos[0].hijos;
          if(filas?.length!==4)return null;
          const c=document.querySelector('#vista-previa');
          const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data, colores=[0,0];
          for(let i=0;i<d.length;i+=4){
            if(d[i]===222&&d[i+1]===17&&d[i+2]===74&&d[i+3]===255)colores[0]++;
            if(d[i]===21&&d[i+1]===91&&d[i+2]===237&&d[i+3]===255)colores[1]++;
          }
          return {colores, filas:filas.map(r=>[
            r.hijos.find(n=>n.tipo==='TextView')?.textoDinamico,
            r.hijos.find(n=>n.tipo==='ImageView')?.imagen?.pixeles?.[0] ?? null])};
        }'''
        page.wait_for_function(f"()=>{{const a=({ver})();return a?.filas?.length===4;}}")
        salida=page.evaluate(ver)
        assert sorted(salida["filas"])==[
            ["com.hola.listas",None],
            ["org.fixture.a","#de114aff"],
            ["org.fixture.b","#155bedff"],
            ["org.fixture.c",None],
        ], salida
        assert not errors, errors
        print("STUDIO_INSTALLED_PNG_PIXELS_OK", json.dumps(salida))
        browser.close()
