#!/usr/bin/env python3
"""Run Studio's own-build exact-method path on a fresh authored counter."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from time import monotonic, sleep
from playwright.sync_api import expect, sync_playwright

p = argparse.ArgumentParser()
p.add_argument("site", type=Path)
p.add_argument("sdk", type=Path, help="recognized local API 34 SDK/stub")
p.add_argument("--chromium")
options = p.parse_args()
root = options.site.resolve(strict=True)
assert root.name == "apkc-studio"
with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=root.parent)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/apkc-studio/"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=options.chromium, args=[
            "--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking",
            "--js-flags=--liftoff-only",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"])
        page = browser.new_page(viewport={"width": 1440, "height": 1000}, accept_downloads=False)
        page.add_init_script("""{
          const post = Worker.prototype.postMessage;
          window.wireMetodo = [];
          Worker.prototype.postMessage = function(m, ...a) {
            if (m?.tipo === 'metodo-exacto-proyecto' || m?.argv?.[0] === 'build')
              wireMetodo.push([m.tipo, m.sesion || null, m.instancia || null]);
            if (m?.tipo === 'metodo-exacto-proyecto' && window.cerrarAntesDelMetodo) {
              window.cerrarAntesDelMetodo = false;
              post.call(this, {tipo:'forzar-nueva-instancia', id:-1});
            }
            return post.call(this, m, ...a);
          };
        }""")
        requests, errors = [], []
        page.on("request", lambda request: requests.append(request.url))
        page.on("pageerror", lambda e: errors.append(str(e)))
        def esperar(expresion, seconds=30):
            limite = monotonic() + seconds
            while monotonic() < limite:
                try:
                    if page.evaluate(expresion):
                        return
                except Exception:
                    pass
                sleep(.15)
            raise AssertionError((expresion, errors))

        page.goto(url)
        esperar("crossOriginIsolated && !!navigator.serviceWorker.controller && !!window.PREVIA_PANEL")
        page.evaluate("""() => {
          document.querySelector('#plantilla').value = 'contador';
          document.querySelector('#crear-proyecto').click();
        }""")
        esperar("/proyecto creado/i.test(document.querySelector('#estado-crear').textContent)")
        page.locator("#android-jar").set_input_files(options.sdk.resolve(strict=True))
        assert page.evaluate("()=>usarJarElegido()") is True
        page.evaluate("""async () => {
          window.runtimeModelo = (await import('./vista-previa.js')).modeloActual;
          window.total = () => (runtimeModelo()?.ejecucion?.capturas || [])
            .filter(c => c.id === 'id/total').at(-1)?.texto;
          window.sumar = () => PREVIA_PANEL.pulsar(runtimeModelo().ejecucion.oyentes.find(o => o.id === 'id/pulsar').idRef);
          window.rutaJava = '/proyecto/src/' +
            (await hospedador.texto('/proyecto/AndroidManifest.xml')).match(/package=["']([^"']+)/)[1].replaceAll('.','/') +
            '/MainActivity.java';
          window.fuenteOriginal = await hospedador.texto(rutaJava);
          window.editar = async f => {
            await abrir(rutaJava);
            EDITOR.cambiar(0, document.querySelector('#codigo').value.length, f, [0,0]);
            return guardar();
          };
        }""")
        # Actual compiler entry point and real APK loaded by Studio.
        built = page.evaluate("()=>compilarDebug()")
        assert built.get("codigo") == 0, built
        esperar("runtimeModelo()?.ejecucion?.oyentes?.some(o=>o.id==='id/pulsar')")
        package = page.evaluate("runtimeModelo().paquete")
        signature = "L" + package.replace(".", "/") + "/MainActivity$1;/onClick(Landroid/view/View;)V"
        page.evaluate("()=>sumar()")
        esperar("total()==='Pulsos: 1'")
        identity = page.evaluate("()=>PREVIA_PANEL.fichaMetodoExacto()")
        assert identity and identity["instancia"] == 1, identity
        persisted = page.evaluate("""async () => {
          window.huellaRuta = async path => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await hospedador.bytes(path)))).join(',');
          window.ultimosHashes = () => Promise.all(['/sdk/ultimo.apk','/sdk/ultimo.json'].map(huellaRuta));
          document.querySelector('#panel-tab-compilar').click();
          document.querySelector('#panel-inferior').hidden = false;
          document.querySelector('#metodo-exacto').open = true;
          return { ultimos:await ultimosHashes(), build:await huellaRuta('/proyecto/build/app.apk') };
        }""")
        field = page.locator("#metodo-exacto-firma")
        own = page.locator("#metodo-exacto-propio")
        run = page.locator("#metodo-exacto-aplicar")
        status = page.locator("#metodo-exacto-estado")

        def preparar(firma):
            page.evaluate("""()=> {
              document.querySelector('#panel-tab-compilar').click();
              document.querySelector('#metodo-exacto').open = true;
            }""")
            field.fill(firma)
            own.check()

        def editar(script):
            assert page.evaluate("()=>editar(" + script + ")")

        def verificar_contador(n):
            assert page.evaluate("total()") == f"Pulsos: {n}"
            assert page.evaluate("()=>PREVIA_PANEL.fichaMetodoExacto()") == identity

        editar("fuenteOriginal.replace('pulsos + 1','pulsos + 5')")
        preparar(signature.replace("onClick", "inexistente"))
        count = page.evaluate("wireMetodo.length")
        run.evaluate("b=>b.click()")
        assert page.evaluate("wireMetodo.length") == count
        run.click()
        expect(status).to_contain_text("el método seleccionado no está declarado", timeout=45000)
        verificar_contador(1)
        assert page.evaluate("()=>ultimosHashes()") == persisted["ultimos"]
        assert page.evaluate("()=>huellaRuta('/proyecto/build/app.apk')") != persisted["build"]
        editar("fuenteOriginal.replace('pulsos + 1','pulsos + 5').replace('super.onCreate(savedInstanceState);','super.onCreate(savedInstanceState); pulsos = 99;')")
        preparar(signature)
        run.click()
        expect(status).to_contain_text("otro cambio de código", timeout=45000)
        verificar_contador(1)
        editar("fuenteOriginal.replace('pulsos + 1','pulsos + 5')")
        preparar(signature)
        run.click()
        expect(status).to_contain_text("Solo se cambió este método", timeout=45000)
        verificar_contador(1)
        page.evaluate("()=>sumar()")
        verificar_contador(6)
        editar("fuenteOriginal")
        preparar(signature)
        run.click()
        expect(status).to_contain_text("Solo se cambió este método", timeout=45000)
        verificar_contador(6)
        page.evaluate("()=>sumar()")
        verificar_contador(7)
        trace = page.evaluate("wireMetodo.filter(x=>x[0]==='metodo-exacto-proyecto')")
        assert trace == [["metodo-exacto-proyecto", identity["sesion"], identity["instancia"]]] * 4, trace
        assert page.evaluate("()=>ultimosHashes()") == persisted["ultimos"]
        # Controlled boundary: expire the genuine Worker lease just before sending.
        # The dedicated message must refuse rather than bootstrap a second runtime.
        editar("fuenteOriginal.replace('pulsos + 1','pulsos + 5')")
        preparar(signature)
        page.evaluate("window.cerrarAntesDelMetodo = true")
        run.click()
        expect(status).to_contain_text("la sesión viva ya no corresponde", timeout=45000, ignore_case=True)
        live = page.evaluate("()=>hospedador.sondear()")
        assert live["sesionActiva"] is False and live["instanciasSesion"] == 1, live
        assert page.evaluate("()=>ultimosHashes()") == persisted["ultimos"]

        # Even byte-identical same-package APK loaded as a local drop is not an
        # own Studio build launch. Opening the menu cannot grant provenance.
        page.evaluate("""async () => {
          [...document.querySelectorAll('button[data-vista="vista"]')].find(b=>b.getClientRects().length).click();
          if (document.querySelector('#vista-modo-emulador, #vista-layout-canvas')) throw Error('La vista Emulador conserva el selector de diseño');
          const bytes = await hospedador.bytes('/sdk/ultimo.apk'), dataTransfer = new DataTransfer();
          dataTransfer.items.add(new File([bytes], 'copia.apk', {type:'application/vnd.android.package-archive'}));
          document.querySelector('#vista-previa').dispatchEvent(new DragEvent('drop', {bubbles:true,cancelable:true,dataTransfer}));
        }""")
        esperar("runtimeModelo()?.paquete && PREVIA_PANEL.idSesion() !== " + repr(identity["sesion"]))
        page.evaluate("()=>sumar()")
        assert page.evaluate("()=>PREVIA_PANEL.fichaMetodoExacto()") is None
        page.evaluate("""()=> {
          [...document.querySelectorAll('button[data-vista="pestana"]')].find(b=>b.getClientRects().length).click();
          document.querySelector('#panel-tab-compilar').click();
          document.querySelector('#panel-inferior').hidden = false;
        }""")
        preparar(signature)
        before = page.evaluate("wireMetodo.length")
        run.click()
        expect(status).to_contain_text("build de tu proyecto")
        assert page.evaluate("wireMetodo.length") == before
        assert page.evaluate("()=>ultimosHashes()") == persisted["ultimos"]
        assert not errors, errors
        assert all(r.startswith(url) or r.startswith("data:") or r.startswith("blob:") for r in requests), requests
        print("STUDIO_OWN_BUILD_EXACT_METHOD_1_6_7_SAME_SESSION_MISSING_AND_OTHER_BODY_REFUSED")
        print("STUDIO_EXACT_METHOD_STALE_WORKER_AND_SAME_PACKAGE_DROP_REFUSED_LAST_APK_UNCHANGED")
        browser.close()
