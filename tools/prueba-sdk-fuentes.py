#!/usr/bin/env python3
"""Prueba Studio Pages sin tráfico externo, con SDK aportados localmente."""
import argparse
import hashlib
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright

parser=argparse.ArgumentParser()
parser.add_argument("site",type=Path)
parser.add_argument("sdk34",type=Path,help="ZIP Google API34 ya obtenido")
parser.add_argument("stub33",type=Path,help="stub AOSP API33 local, no distribuido")
parser.add_argument("--chromium")
parser.add_argument("--touch",action="store_true",help="viewport móvil con entrada táctil en Chromium")
args=parser.parse_args()
root=args.site.resolve(strict=True)
assert root.name=="apkc-studio"
official="6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad"
stub="930a1615110a8472d092b2a3bc71b0729c31dc47555fde3c9afa0d9f187ec204"
state={"stub":None,"sdk":None}
requests=[]

class Serve(SimpleHTTPRequestHandler):
    def do_GET(self):
        ruta=self.path.split("?")[0]
        requests.append(ruta)
        if ruta in ("/apkc-studio/android-stub.json","/apkc-studio/android-jar-info"):
            info=state["stub" if ruta.endswith("stub.json") else "sdk"]
            if info is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type","application/json")
            self.end_headers()
            self.wfile.write(json.dumps(info).encode())
            return
        if not ruta.startswith("/apkc-studio/"):
            self.send_error(404)
            return
        super().do_GET()

with ThreadingHTTPServer(("127.0.0.1",0),partial(Serve,directory=root.parent)) as server:
    Thread(target=server.serve_forever,daemon=True).start()
    url=f"http://127.0.0.1:{server.server_port}/apkc-studio/"
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=args.chromium,args=["--no-sandbox","--disable-dev-shm-usage"])
        page=browser.new_page(viewport={"width":390 if args.touch else 1440,"height":844 if args.touch else 1000},
                              has_touch=args.touch,is_mobile=args.touch)
        outside=[]
        page.route("**/*",lambda r:r.continue_() if r.request.url.startswith(url) else (outside.append(r.request.url),r.abort()))
        page.goto(url)
        page.wait_for_function("() => crossOriginIsolated && !!navigator.serviceWorker.controller")
        page.wait_for_function("() => typeof window.consultarJarDelSdk === 'function'")
        api=page.locator("#api-version")
        fuente=page.locator("#estado-jar-sdk")
        boton=page.locator("#traer-android-jar")
        pin=page.locator("#sdk-descarga")
        aosp=page.locator("#sdk-aosp-estado")
        status=page.locator("#estado-jar")
        expect(api).to_have_value("34")
        assert api.locator("option:not([disabled])").evaluate_all("a=>a.map(o=>o.value)")==["34","35"]
        state["stub"]={"version":34,"bytes":3003638,"sha256":"0"*64,"origen":"AOSP"}
        page.evaluate("consultarJarDelSdk()")
        expect(fuente).to_contain_text("Sin un JAR reconocido para API 34")
        assert boton.evaluate("e=>e.hidden")
        state["stub"]["sha256"]=stub
        page.evaluate("consultarJarDelSdk()")
        expect(fuente).to_contain_text("stub AOSP parcial de API 34")
        assert not boton.evaluate("e=>e.hidden")
        expect(boton).to_have_text("Traer stub AOSP parcial")
        expect(aosp).to_contain_text("stub parcial de API 34")
        assert pin.get_attribute("href").endswith("platform-34-ext7_r03.zip")

        api.select_option("35")
        state["sdk"]={"disponible":True,"version":34,"bytes":26361808}
        page.evaluate("consultarJarDelSdk()")
        expect(fuente).to_contain_text("Sin un JAR reconocido para API 35")
        assert boton.evaluate("e=>e.hidden")
        expect(aosp).to_contain_text("no hay un JAR verificado de API 35")
        assert pin.get_attribute("href").endswith("platform-35_r02.zip")
        state["sdk"]={"disponible":True,"version":35,"bytes":27092450}
        page.evaluate("consultarJarDelSdk()")
        expect(fuente).to_contain_text("Se comprobará su huella")
        expect(boton).to_have_text("Traer JAR del SDK local")
        assert not boton.evaluate("e=>e.hidden")
        page.evaluate("""()=>{
          const api=document.querySelector("#api-version");
          api.value="33"; api.dispatchEvent(new Event("change"));
        }""")
        expect(api).to_have_value("34")

        picker=page.locator("#android-jar")
        picker.set_input_files(args.sdk34.resolve())
        page.evaluate("usarJarElegido()")
        expect(status).to_contain_text("API 34 verificada por huella")
        sha=lambda:page.evaluate("""async()=> {
          const {hospedador}=await import("./pestana.js");
          const buf=await crypto.subtle.digest("SHA-256",await hospedador.bytes("/sdk/android.jar"));
          return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,"0")).join("");
        }""")
        assert sha()==official
        picker.set_input_files(args.stub33.resolve())
        fail=page.evaluate('usarJarElegido().then(()=>"accepted",e=>e.message)')
        assert "No se pudo verificar la API" in fail,fail
        assert sha()==official
        assert not [r for r in requests if r.endswith(("/android-jar","/android-stub-34.jar"))],requests
        assert not outside,outside
        print("STUDIO_SDK_SOURCES_EXACT_OFFICIAL_LOCAL_AND_APIS_PENDING_OK", "touch" if args.touch else "desktop")
        print("STUDIO_TEST_UNSUPPORTED_STUB33_SHA256",hashlib.sha256(args.stub33.read_bytes()).hexdigest())
        browser.close()
