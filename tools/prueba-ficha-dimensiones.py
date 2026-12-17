import os, sys
from playwright.sync_api import expect, sync_playwright
# Requires Playwright and a compatible Chromium binary. Supply a disposable or published static
# APKC Studio URL; this script creates one synthetic project per disposable browser context.
url=sys.argv[1]
environ={**os.environ}
if url.startswith("https") and os.environ.get("CERT_HOME"):
    environ["HOME"]=os.environ["CERT_HOME"]
with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),
      env=environ,args=['--no-sandbox','--disable-dev-shm-usage']+
      (['--proxy-server='+os.environ["HTTPS_PROXY"]] if url.startswith("https") and os.environ.get('HTTPS_PROXY') else []))
  for mobile in [False, True]:
    ctx=b.new_context(viewport={"width":390,"height":844} if mobile else {"width":1365,"height":900},has_touch=mobile)
    pg=ctx.new_page()
    pg.on('pageerror',lambda e:print('browser error',e,flush=True))
    pg.goto(url)
    pg.wait_for_function("() => Boolean(window.LAUNCHER) && crossOriginIsolated",timeout=60000)
    def act(selector): (pg.locator(selector).tap() if mobile else pg.locator(selector).click())
    pg.locator('#plantilla').select_option('contador')
    act('#crear-proyecto')
    pg.wait_for_function("() => location.hash === '#pestana' && /proyecto creado/i.test(document.querySelector('#estado-crear').textContent)")
    pg.evaluate("abrir('/proyecto/res/layout/main.xml', true)")
    pg.evaluate("""() => {
      if (!PREVIA_PANEL.estado().visible) document.querySelector('#previa-alternar').click();
      document.querySelector('#previa-modo-vivo').click();
      document.querySelector('#previa-modo-editar').click();
    }""")
    pg.wait_for_function("() => PREVIA_PANEL.modeloVivo()?.raiz?.hijos?.length >= 2")
    print("nodes",mobile,pg.evaluate("""PREVIA_PANEL.modeloVivo().raiz.hijos.map(n=>[n.id,n.tipo,n.rect])"""),flush=True)
    sel=pg.evaluate("""async () => {
      const vp=await import('./vista-previa.js');
      const c=document.querySelector('#previa-vivo-canvas');c.scrollIntoView({block:'center'});
      const m=PREVIA_PANEL.modeloVivo(), r=c.getBoundingClientRect();
      return vp.rectsEscalados(m,c.clientWidth,c.clientHeight).filter(n=>n.id).map(n=>({id:n.id,x:r.x+n.x+n.ancho/2,y:r.y+n.y+n.alto/2,at:document.elementFromPoint(r.x+n.x+n.ancho/2,r.y+n.y+n.alto/2)?.id}));
    }""")
    print('points',sel,flush=True)
    for i,(nodo,valor) in enumerate(zip(sel[-2:],['10dp','10 dp'])):
      if i:
        act('#previa-propiedades-cerrar')
        pg.evaluate('document.querySelector("#previa-vivo-canvas").scrollIntoView({block:"center"})')

      assert pg.evaluate("p => document.elementFromPoint(p.x,p.y)?.id",nodo)=="previa-vivo-canvas"
      (pg.touchscreen.tap if mobile else pg.mouse.click)(nodo['x'],nodo['y'])
      print("prop",nodo['id'],pg.locator('#previa-propiedades-titulo').text_content(),flush=True)
      campo=pg.locator('#previa-propiedades-campos [data-propiedad="android:layout_width"]')
      expect(campo).to_be_visible()
      if mobile: campo.tap()
      else: campo.click()
      print("before",campo.input_value(),flush=True)
      pg.keyboard.press('Control+a')
      pg.keyboard.insert_text(valor)
      print("typed",campo.input_value(),flush=True)
      pg.keyboard.press('Enter')
      pg.wait_for_timeout(500)
      expect(campo).to_have_value("10dp")
      expect(campo).to_be_focused()
      assert nodo['id'] in pg.locator('#previa-propiedades-titulo').text_content()
      pg.wait_for_function("id => PREVIA_PANEL.modeloVivo().raiz.hijos.find(n=>n.id===id)?.rect.ancho===10",arg=nodo["id"])
      xml=pg.locator('#codigo').input_value()
      expected=[10,64] if i==0 else [10,10]
      assert pg.evaluate("PREVIA_PANEL.modeloVivo().raiz.hijos.map(n=>n.rect.ancho)")==expected
      for bad in ["","10 bananas"]:
        pg.keyboard.press("Control+a")
        if bad: pg.keyboard.insert_text(bad)
        else: pg.keyboard.press("Backspace")
        pg.keyboard.press("Enter")
        expect(campo).to_be_focused()
        expect(campo).to_have_attribute("aria-invalid","true")
        expect(pg.locator("#error-prop-android-layout_width")).to_be_visible()
        assert pg.locator('#codigo').input_value()==xml
        pg.keyboard.press("Escape")
        expect(campo).to_have_value("10dp")
        expect(pg.locator("#error-prop-android-layout_width")).to_be_hidden()
      pg.keyboard.press("Control+a")
      pg.keyboard.insert_text("10 dp")
      pg.keyboard.press("Enter")
      expect(campo).to_be_focused()
      expect(campo).to_have_value("10dp")
      assert pg.locator('#codigo').input_value()==xml
      print("STUDIO_WIDTH_EXACT_COMMIT_VALIDATION_NOOP_OK", mobile, nodo["id"],flush=True)
    pg.evaluate("document.querySelector('#previa-editar-deshacer').click()")
    pg.wait_for_function("() => PREVIA_PANEL.modeloVivo().raiz.hijos[1].rect.ancho===64")
    expect(campo).to_have_value("wrap_content")
    pg.evaluate("document.querySelector('#previa-editar-rehacer').click()")
    pg.wait_for_function("() => PREVIA_PANEL.modeloVivo().raiz.hijos[1].rect.ancho===10")
    expect(campo).to_have_value("10dp")
    print("STUDIO_WIDTH_ONE_UNDO_REDO_OK",mobile,flush=True)
    ctx.close()
