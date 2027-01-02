// Focused APKC listener-inspector browser gate. It compiles source fixtures through the actual
// Studio WASM worker, then exercises the running DEX-backed preview through real pointer input.
// Run with APKC_WASM and ANDROID_JAR pinned by listener-inspector-review.yml.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { chromium, firefox } = require("playwright");

const root = __dirname;
const browserName = process.env.APKC_BROWSER || "chromium";
const engine = browserName === "firefox" ? firefox : browserName === "chromium" ? chromium : null;
if (!engine) throw new Error("APKC_BROWSER must be chromium or firefox");
const wasm = process.env.APKC_WASM || "";
const jar = process.env.ANDROID_JAR || "";
if (!fs.existsSync(wasm) || !fs.existsSync(jar)) throw new Error("APKC_WASM and ANDROID_JAR must exist");

function assert(name, ok, detail = "") {
  if (!ok) throw new Error(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function startServer(port) {
  const proc = spawn(process.execPath, [path.join(root, "servidor.js"), String(port)], {
    cwd: root,
    env: { ...process.env, APKC_WASM: path.resolve(wasm), ANDROID_JAR: path.resolve(jar) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  proc.stdout.on("data", (b) => { output += b; });
  proc.stderr.on("data", (b) => { output += b; });
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    try { if ((await fetch(`http://127.0.0.1:${port}/index.html`)).ok) return { proc, output: () => output }; }
    catch (_) { /* wait for local server */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill("SIGTERM");
  throw new Error("Studio server did not start: " + output.slice(-1000));
}

function sourceFixture(kind) {
  const base = path.join(root, "prueba-event-listener-fixtures", kind);
  const read = (relative) => fs.readFileSync(path.join(base, relative), "utf8");
  const layout = read("res/layout/main.xml");
  return {
    "AndroidManifest.xml": read("AndroidManifest.xml"),
    "res/layout/main.xml": kind === "xml-baseline"
      ? layout.replace("</LinearLayout>", ' <Button android:layout_width="match_parent" android:layout_height="wrap_content" android:text="No ID" android:onClick="xmlClick"/>\n</LinearLayout>')
      : layout,
    "src/com/apkc/listeners/MainActivity.java": read("src/com/apkc/listeners/MainActivity.java"),
    "src/com/apkc/listeners/R.java": read("src/com/apkc/listeners/R.java"),
  };
}

async function openIsolatedPage(browser, url) {
  const context = await browser.newContext({ serviceWorkers: "allow" });
  const page = await context.newPage();
  const browserErrors = [];
  page.on("pageerror", (e) => browserErrors.push(String(e.message || e)));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.hospedador && !!window.ARBOL && !!window.compilarDebug,
    null, { timeout: 30000 });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  if (!await page.evaluate(() => !!navigator.serviceWorker.controller)) {
    await page.reload({ waitUntil: "domcontentloaded" });
  }
  await page.waitForFunction(() => crossOriginIsolated && !!navigator.serviceWorker.controller,
    null, { timeout: 30000 });
  const isolation = await page.evaluate(() => ({
    isolated: crossOriginIsolated,
    controlled: !!navigator.serviceWorker.controller,
    controller: navigator.serviceWorker.controller?.scriptURL || "",
  }));
  assert(`${browserName} normal service worker and cross-origin isolation`,
    isolation.isolated && isolation.controlled && /\/sw\.js(?:\?|$)/.test(isolation.controller), JSON.stringify(isolation));
  return { context, page, browserErrors };
}

async function seedProject(page, files) {
  await page.evaluate(async (entries) => {
    for (const [relative, text] of Object.entries(entries)) {
      const bytes = new TextEncoder().encode(text);
      const r = await window.hospedador.escribir("/proyecto/" + relative, bytes);
      if (r?.error) throw new Error(r.error);
    }
    await window.hospedador.limpiar("/proyecto/build");
    await window.refrescarArbol();
    await window.abrir("/proyecto/AndroidManifest.xml");
  }, files);
}

async function compileThroughPreview(page) {
  // The DEX preview runs in the editor's phone pane. Enter the visible Editor activity,
  // open that pane through its toolbar if needed, then select its Emulador tab.
  await page.locator('.actividad button[data-vista="pestana"]').click();
  await page.waitForFunction(() => document.body.dataset.vista === "pestana");
  const previewPane = page.locator("#previa-lateral");
  if (!await previewPane.isVisible()) await page.locator("#previa-alternar").click();
  await previewPane.waitFor({ state: "visible" });
  await page.locator("#previa-modo-emulador").click();
  await page.locator("#previa-compilar-debug").click();
  const deadline = Date.now() + 180000;
  let proof = null;
  while (Date.now() < deadline) {
    proof = await page.evaluate(async () => {
      const { modeloActual } = await import("/vista-previa.js");
      const model = modeloActual();
      const apk = await window.hospedador.bytes("/proyecto/build/app.apk").catch(() => null);
      const callbacks = model?.ejecucion?.oyentes_evento;
      return { bytes: apk?.byteLength || apk?.length || 0, package: model?.paquete || "",
        callbacks: Array.isArray(callbacks) ? callbacks : [] };
    });
    if (proof.package === "com.apkc.listeners" && proof.callbacks.length > 0 && proof.bytes > 1000) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!(proof?.package === "com.apkc.listeners" && proof.callbacks.length > 0 && proof.bytes > 1000)) {
    throw new Error(`APKC build did not produce the listener APK: bytes=${proof?.bytes || 0}; package=${proof?.package || ""}; callbacks=${proof?.callbacks?.length || 0}`);
  }
  const result = { apkBytes: proof.bytes, modelPackage: proof.package, events: proof.callbacks };
  assert("APKC built and launched the actual synthetic DEX APK", result.apkBytes > 1000,
    `APK bytes=${result.apkBytes}; package=${result.modelPackage}; callbacks=${result.events.length}`);
  return result.events;
}

async function centerOf(page, selector) {
  const point = await page.evaluate(async (which) => {
    const { rectsEscalados } = await import("/vista-previa.js");
    const canvas = document.getElementById("previa-lateral-canvas");
    if (!canvas) return null;
    const model = canvas.__modeloPintado;
    const space = canvas.__espacio;
    if (!model || !space?.ancho || !space?.alto) return null;
    const box = canvas.getBoundingClientRect();
    const scrollY = Number(canvas.dataset.desplazamiento || 0);
    const scrollX = Number(space.desplazamientoX || 0);
    const all = rectsEscalados(model, space.ancho, space.alto, null, scrollY, scrollX);
    const found = all.filter((r) => which.id !== undefined ? r.id === which.id &&
      (which.text === undefined || r.texto === which.text) : r.texto === which.text);
    const index = which.nth || 0;
    const r = found[index];
    if (!r) return { matches: found.length, rects: all.map(x => ({ id: x.id, text: x.texto, type: x.tipo, path: x.ruta })) };
    return { x: box.left + (r.x + r.ancho / 2) * box.width / space.ancho,
      y: box.top + (r.y + r.alto / 2 + (canvas.__bajada || 0)) * box.height / space.alto,
      id: r.id, text: r.texto, type: r.tipo, path: r.ruta, matches: found.length };
  }, selector);
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error("preview view not found: " + JSON.stringify(point));
  }
  return point;
}

async function clickView(page, selector) {
  const point = await centerOf(page, selector);
  await page.mouse.click(point.x, point.y);
  return point;
}

async function modelStatus(page) {
  return page.evaluate(async () => {
    const { modeloActual } = await import("/vista-previa.js");
    const root = modeloActual()?.raiz;
    const stack = root ? [root] : [];
    while (stack.length) {
      const node = stack.pop();
      if (node?.id === "id/status") return node.textoDinamico || node.texto || "";
      for (const child of node?.hijos || []) stack.push(child);
    }
    return "";
  });
}

async function previewProof(page, point = null) {
  return page.evaluate(async (point) => {
    const canvas = document.getElementById("previa-lateral-canvas");
    const box = canvas?.getBoundingClientRect();
    const model = canvas?.__modeloPintado;
    // `canvas.__modeloPintado` is already normalized/measured for rendering. Keep the
    // exact parsed `apkc preview` tree alongside it so geometry failures can be assigned
    // to the native model or to a Studio transformation without guessing from scaled dp.
    const { modeloActual } = await import("/vista-previa.js");
    const workerModel = modeloActual();
    const space = canvas?.__espacio;
    const rawTree = [];
    const stack = model?.raiz ? [{ node: model.raiz, depth: 0 }] : [];
    while (stack.length && rawTree.length < 32) {
      const { node, depth } = stack.pop();
      rawTree.push({ depth, type: node?.tipo, id: node?.id, idRef: node?.idRef, text: node?.texto,
        rect: node?.rect, width: node?.ancho, height: node?.alto, children: node?.hijos?.length || 0 });
      for (let i = (node?.hijos?.length || 0) - 1; i >= 0; i--) stack.push({ node: node.hijos[i], depth: depth + 1 });
    }
    const workerTree = [];
    const workerStack = workerModel?.raiz ? [{ node: workerModel.raiz, depth: 0 }] : [];
    while (workerStack.length && workerTree.length < 32) {
      const { node, depth } = workerStack.pop();
      workerTree.push({ depth, type: node?.tipo, id: node?.id, idRef: node?.idRef, text: node?.texto,
        rect: node?.rect, width: node?.ancho, height: node?.alto, children: node?.hijos?.length || 0 });
      for (let i = (node?.hijos?.length || 0) - 1; i >= 0; i--) workerStack.push({ node: node.hijos[i], depth: depth + 1 });
    }
    const hit = point && box && space ? await import("/previa-panel.js").then(({ oyenteEnPunto }) => {
      return oyenteEnPunto(model, space.ancho, space.alto,
        (point.x - box.left) * (space.ancho / box.width),
        (point.y - box.top) * (space.alto / box.height) - (canvas.__bajada || 0),
        Number(canvas.dataset.desplazamiento || 0), 0);
    }) : null;
    const targetRects = box && space && model ? await import("/vista-previa.js").then(({ rectsEscalados }) =>
      rectsEscalados(model, space.ancho, space.alto, null,
        Number(canvas.dataset.desplazamiento || 0), Number(space.desplazamientoX || 0))
        .filter(r => ["id/target", "id/remove", "id/xmlonly"].includes(r.id))
        .map(r => ({ id: r.id, text: r.texto, x: r.x, y: r.y, width: r.ancho, height: r.alto, depth: r.profundidad, listener: r.oyente }))) : [];
    return {
      activity: document.body.dataset.vista,
      paneVisible: !!document.getElementById("previa-lateral") && !document.getElementById("previa-lateral").hidden,
      emulatorSelected: document.getElementById("previa-modo-emulador")?.getAttribute("aria-selected"),
      renderHidden: document.getElementById("previa-render")?.hidden,
      canvasBox: box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null,
      canvasModel: model ? { package: model.paquete, listeners: model.ejecucion?.oyentes_evento?.length || 0 } : null,
      workerModel: workerModel ? { package: workerModel.paquete, nodes: workerModel.nodos || 0 } : null,
      workerTree,
      rawTree,
      canvasScroll: space ? { y: Number(canvas?.dataset.desplazamiento || 0), x: Number(space.desplazamientoX || 0) } : null,
      canvasSpace: space ? { width: space.ancho, height: space.alto, decorTop: canvas?.__bajada || 0 } : null,
      targetRects,
      hit: hit ? { id: hit.id, idRef: hit.idRef, text: hit.texto, listener: hit.oyente, viewInstance: hit.instanciaVista } : null,
      renderStatus: document.getElementById("previa-render-estado")?.textContent || "",
      status: await (async () => {
        const { modeloActual } = await import("/vista-previa.js");
        const stack = modeloActual()?.raiz ? [modeloActual().raiz] : [];
        while (stack.length) { const n = stack.pop(); if (n?.id === "id/status") return n.textoDinamico || n.texto || ""; stack.push(...(n?.hijos || [])); }
        return "";
      })(),
      hostProbe: await window.hospedador?.sondear?.().catch(error => ({ error: String(error) })) || null,
      hostCommandTrace: window.__listenerCommandTrace || [],
      geometry: window.__geometriaLienzo ? { ...window.__geometriaLienzo } : null,
    };
  }, point);
}

async function waitStatus(page, expected) {
  await page.waitForFunction(async (text) => {
    const { modeloActual } = await import("/vista-previa.js");
    const stack = modeloActual()?.raiz ? [modeloActual().raiz] : [];
    while (stack.length) {
      const node = stack.pop();
      if (node?.id === "id/status") return (node.textoDinamico || node.texto || "") === text;
      for (const child of node?.hijos || []) stack.push(child);
    }
    return false;
  }, expected, { timeout: 15000 });
  return modelStatus(page);
}

async function navigateSource(page, method, expectedLine, proto) {
  const cards = page.locator("#vista-oyentes .previa-evento-oyente");
  const [className, methodName] = method.split(".");
  const card = cards.filter({ hasText: className }).filter({ hasText: methodName })
    .filter({ hasText: proto }).first();
  const button = card.locator("button.previa-evento-oyente-fuente");
  if (!await button.isEnabled()) {
    throw new Error(`source navigation disabled for ${method}: ${await button.getAttribute("title") || "no title"}; card=${await card.innerText()}`);
  }
  await button.click();
  await page.waitForFunction((expectedLine) => {
    const area = document.getElementById("codigo");
    const route = window.documentoActivo?.()?.ruta || "";
    const line = area ? area.value.slice(0, area.selectionStart).split("\n").length : 0;
    return route === "/proyecto/src/com/apkc/listeners/MainActivity.java" && line === expectedLine;
  }, expectedLine, { timeout: 15000 });
  const state = await page.evaluate(() => {
    const area = document.getElementById("codigo");
    const route = window.documentoActivo()?.ruta || "";
    const line = area ? area.value.slice(0, area.selectionStart).split("\n").length : 0;
    const opened = [...(window.ARBOL?.abiertos || [])];
    return { route, line, selection: area?.value.slice(area.selectionStart, area.selectionEnd) || "",
      dirs: opened.filter(x => x.startsWith("/proyecto/src")) };
  });
  assert(`${method} navigates to exact Java source line`,
    state.route === "/proyecto/src/com/apkc/listeners/MainActivity.java" && state.line === expectedLine &&
    state.selection.length > 0, JSON.stringify(state));
  assert(`${method} expands only the containing source folders`,
    ["/proyecto/src", "/proyecto/src/com", "/proyecto/src/com/apkc", "/proyecto/src/com/apkc/listeners"]
      .every(dir => state.dirs.includes(dir)), state.dirs.join(","));
}

async function baselineScenario(browser, url) {
  const { context, page, browserErrors } = await openIsolatedPage(browser, url);
  try {
    await seedProject(page, sourceFixture("xml-baseline"));
    const events = await compileThroughPreview(page);
    const clickProgram = events.find(e => e.origen === "setOnClickListener" && /MainActivity\$2/.test(e.claseOyente || e.clase || ""));
    const xml = events.find(e => e.origen === "android:onClick" && e.metodo === "xmlClick");
    const watcher = events.find(e => e.origen === "addTextChangedListener" && e.metodo === "onTextChanged" && /MainActivity\$4/.test(e.claseOyente || e.clase || ""));
    assert("effective programmatic listener overrides its XML declaration", !!clickProgram &&
      clickProgram.linea === 20 && clickProgram.proto === "(Landroid/view/View;)V" &&
      !events.some(e => e.origen === "android:onClick" && e.id === "id/target"), JSON.stringify(clickProgram));
    assert("XML listener and TextWatcher callbacks carry DEX source locations", !!xml && xml.linea === 27 && !!watcher && watcher.linea === 22,
      JSON.stringify({ xml, watcher }));

    await page.locator('.actividad button[data-vista="vista"]').click();
    await page.waitForFunction(() => document.body.dataset.vista === "vista");
    const openInspector = page.locator("#vista-inspector-abrir");
    if (await openInspector.isVisible()) await openInspector.click();
    await page.locator("#vista-seccion-pulsos").click();
    const listenerDetails = page.locator("#vista-oyentes .previa-eventos-oyentes");
    if (!await listenerDetails.evaluate(node => node.open)) await listenerDetails.locator("summary").click();
    await page.waitForFunction(() => document.querySelector("#vista-oyentes .previa-eventos-oyentes")?.open === true);
    await navigateSource(page, "MainActivity$2.onClick", 20, "(Landroid/view/View;)V");
    await navigateSource(page, "MainActivity$4.onTextChanged", 22, "(Ljava/lang/CharSequence;III)V");
    await navigateSource(page, "MainActivity.xmlClick", 27, "(Landroid/view/View;)V");

    if (await page.evaluate(() => document.body.dataset.vista !== "pestana")) {
      await page.locator('.actividad button[data-vista="pestana"]').click();
      await page.waitForFunction(() => document.body.dataset.vista === "pestana");
    }
    const previewPane = page.locator("#previa-lateral");
    if (!await previewPane.isVisible()) await page.locator("#previa-alternar").click();
    await previewPane.waitFor({ state: "visible" });
    await page.locator("#previa-modo-emulador").click();
    const beforeProgramClick = await previewProof(page);
    const clickRows = beforeProgramClick.targetRects || [];
    assert("Studio reflow preserves distinct rows after measuring a grown wrap_content sibling",
      clickRows.length === 3 && clickRows.every((r, i) => i === 0 ||
        clickRows[i - 1].y + clickRows[i - 1].height <= r.y + 0.001),
      JSON.stringify({ workerTree: beforeProgramClick.workerTree, painted: clickRows }));
    await page.evaluate(() => {
      const host = window.hospedador;
      if (!host || typeof host.ejecutar !== "function") throw new Error("Studio host execute API is unavailable");
      if (window.__listenerCommandTrace) return;
      const trace = [];
      const ejecutar = host.ejecutar.bind(host);
      host.ejecutar = async (...args) => {
        const item = { argv: Array.isArray(args[0]) ? [...args[0]] : args[0], state: "pending" };
        trace.push(item);
        try {
          const result = await ejecutar(...args);
          item.result = { codigo: result?.codigo, ok: result?.ok, consoleTail: String(result?.consola || "").slice(-600) };
          item.state = "resolved";
          return result;
        }
        catch (error) { item.state = "rejected"; item.error = String(error); throw error; }
      };
      window.__listenerCommandTrace = trace;
    });
    const programClickPoint = await clickView(page, { id: "id/target", text: "Target" });
    const afterProgramClick = await waitStatus(page, "FIRST 0 SECOND 1 XML 0 WATCHA 0 WATCHB 0");
    assert("the effective programmatic click changes real guest state, not the overridden XML callback",
      afterProgramClick === "FIRST 0 SECOND 1 XML 0 WATCHA 0 WATCHB 0",
      JSON.stringify({ afterProgramClick, beforeProgramClick, programClickPoint, after: await previewProof(page, programClickPoint) }));
    await clickView(page, { text: "No ID" });
    assert("the static no-ID XML view dispatches through the actual DEX guest",
      await waitStatus(page, "FIRST 0 SECOND 1 XML 1 WATCHA 0 WATCHB 0") ===
        "FIRST 0 SECOND 1 XML 1 WATCHA 0 WATCHB 0");

    await page.evaluate(path => window.abrir(path), "/proyecto/res/layout/main.xml");
    await page.locator("#previa-editar-ejecucion").click();
    const noIdPoint = await centerOf(page, { text: "No ID" });
    await page.mouse.click(noIdPoint.x, noIdPoint.y);
    await page.locator("#previa-editar-ejecucion-propiedad").selectOption("android:onClick");
    await page.locator("#previa-editar-ejecucion-valor").fill("xmlAlt");
    await page.locator("#previa-editar-ejecucion-cambiar").click();
    assert("visible XML editor accepts the exact no-ID callback property",
      /XML modificado/.test(await page.locator("#previa-editar-ejecucion-estado").innerText()));
    await page.locator("#previa-aplicar-recursos").click();
    await page.waitForFunction(async () => {
      const { modeloActual } = await import("/vista-previa.js");
      return modeloActual()?.ejecucion?.oyentes_evento?.some(e => e.origen === "android:onClick" && e.metodo === "xmlAlt");
    }, null, { timeout: 120000 });
    await page.evaluate(path => window.abrir(path), "/proyecto/res/layout/main.xml");
    await page.locator("#previa-editar-ejecucion").click();
    await clickView(page, { text: "No ID" });
    assert("resource-only live rebind keeps the activity state and runs the new XML method",
      await waitStatus(page, "FIRST 0 SECOND 1 XML 11 WATCHA 0 WATCHB 0") ===
        "FIRST 0 SECOND 1 XML 11 WATCHA 0 WATCHB 0");

    await page.locator("#previa-editar-ejecucion").click();
    await page.mouse.click(noIdPoint.x, noIdPoint.y);
    await page.locator("#previa-editar-ejecucion-propiedad").selectOption("android:onClick");
    await page.locator("#previa-editar-ejecucion-valor").fill("");
    await page.locator("#previa-editar-ejecucion-cambiar").click();
    await page.locator("#previa-aplicar-recursos").click();
    await page.waitForFunction(async () => {
      const { modeloActual } = await import("/vista-previa.js");
      return !modeloActual()?.ejecucion?.oyentes_evento?.some(e => e.origen === "android:onClick" && e.metodo === "xmlAlt");
    }, null, { timeout: 120000 });
    await page.locator("#previa-editar-ejecucion").click();
    await clickView(page, { text: "No ID" });
    await new Promise(r => setTimeout(r, 150));
    assert("removing android:onClick stops dispatch without changing guest state",
      await modelStatus(page) === "FIRST 0 SECOND 1 XML 11 WATCHA 0 WATCHB 0", await modelStatus(page));

    await clickView(page, { id: "id/input" });
    const field = page.locator(".previa-campo-texto");
    await field.waitFor({ state: "visible", timeout: 10000 });
    await field.fill("a");
    await field.press("Enter");
    await page.waitForFunction(async () => {
      const { modeloActual } = await import("/vista-previa.js");
      const stack = [modeloActual()?.raiz].filter(Boolean);
      while (stack.length) { const n = stack.pop(); if (n?.id === "id/status") return /WATCHA 1 WATCHB 1/.test(n.textoDinamico || ""); stack.push(...(n?.hijos || [])); }
      return false;
    }, null, { timeout: 15000 });
    assert("real EditText input invokes both registered TextWatchers", /WATCHA 1 WATCHB 1/.test(await modelStatus(page)));

    await clickView(page, { id: "id/remove" });
    await page.waitForFunction(async () => {
      const { modeloActual } = await import("/vista-previa.js");
      const rows = modeloActual()?.ejecucion?.oyentes_evento || [];
      return !rows.some(e => e.id === "id/target" && e.origen === "setOnClickListener") &&
        !rows.some(e => /MainActivity\$3/.test(e.claseOyente || "") && e.metodo === "onTextChanged") &&
        rows.some(e => /MainActivity\$4/.test(e.claseOyente || "") && e.metodo === "onTextChanged");
    }, null, { timeout: 15000 });
    await clickView(page, { id: "id/target", text: "Target" });
    assert("setOnClickListener(null) removes only that effective click callback",
      await modelStatus(page) === "FIRST 0 SECOND 1 XML 11 WATCHA 1 WATCHB 1", await modelStatus(page));
    await clickView(page, { id: "id/input" });
    await page.locator(".previa-campo-texto").fill("ab");
    await page.locator(".previa-campo-texto").press("Enter");
    await page.waitForFunction(async () => {
      const { modeloActual } = await import("/vista-previa.js");
      const stack = [modeloActual()?.raiz].filter(Boolean);
      while (stack.length) { const n = stack.pop(); if (n?.id === "id/status") return /WATCHA 1 WATCHB 2/.test(n.textoDinamico || ""); stack.push(...(n?.hijos || [])); }
      return false;
    }, null, { timeout: 15000 });
    assert("removing one TextWatcher preserves the other real callback", /WATCHA 1 WATCHB 2/.test(await modelStatus(page)));

    const layoutPath = "/proyecto/res/layout/main.xml";
    await page.evaluate(async path => window.abrir(path), layoutPath);
    const sourcePath = "/proyecto/src/com/apkc/listeners/MainActivity.java";
    const appended = await page.evaluate(async path => {
      const current = await window.hospedador.bytes(path);
      const text = new TextDecoder().decode(current);
      return window.hospedador.escribir(path, new TextEncoder().encode(text + "\n// stale source probe\n"));
    }, sourcePath);
    assert("test makes the compiled source map stale via a real project-source change", !appended?.error);
    const card = page.locator(".previa-evento-oyente").filter({ hasText: "MainActivity$2.onClick" }).first();
    await card.locator("button.previa-evento-oyente-fuente").click();
    await page.waitForFunction(() => [...document.querySelectorAll(".previa-evento-oyente-estado")]
      .some(e => e.textContent.includes("El APK o el código cambió")), null, { timeout: 15000 });
    assert("stale source map rejects navigation without leaving the current XML file",
      await page.evaluate(() => window.documentoActivo()?.ruta) === layoutPath);
    assert("browser page reported no uncaught errors", browserErrors.length === 0, browserErrors.join(" | "));
  } finally {
    await context.close();
  }
}

async function duplicateScenario(browser, url) {
  const { context, page, browserErrors } = await openIsolatedPage(browser, url);
  try {
    await seedProject(page, sourceFixture("duplicate-view"));
    const events = await compileThroughPreview(page);
    const duplicateRows = events.filter(e => e.id === "id/duplicate" && e.origen === "setOnClickListener");
    const noIdRows = events.filter(e => !e.id && e.origen === "setOnClickListener");
    assert("duplicate resource IDs keep separate runtime listener instances", duplicateRows.length === 2 &&
      duplicateRows[0].instanciaVista !== duplicateRows[1].instanciaVista &&
      duplicateRows[0].idRef === duplicateRows[1].idRef, JSON.stringify(duplicateRows));
    assert("dynamic no-ID listener remains visible as its own actual instance", noIdRows.length === 1 &&
      noIdRows[0].instanciaVista > 0 && !noIdRows[0].idRef, JSON.stringify(noIdRows));
    await clickView(page, { id: "id/duplicate", text: "First" });
    assert("first same-ID button dispatches to its own callback", await waitStatus(page, "A 1 B 0 C 0") === "A 1 B 0 C 0");
    await clickView(page, { id: "id/duplicate", text: "Second" });
    assert("second same-ID button dispatches to its own callback", await waitStatus(page, "A 1 B 1 C 0") === "A 1 B 1 C 0");
    await clickView(page, { text: "No ID" });
    assert("dynamic no-ID button dispatches independently", await waitStatus(page, "A 1 B 1 C 1") === "A 1 B 1 C 1");
    assert("duplicate-view browser page reported no uncaught errors", browserErrors.length === 0, browserErrors.join(" | "));
  } finally {
    await context.close();
  }
}

async function main() {
  const port = Number(process.env.APKC_LISTENER_PORT || await freePort());
  const server = await startServer(port);
  let browser;
  try {
    browser = await engine.launch({ headless: true });
    const url = `http://127.0.0.1:${port}/index.html`;
    await baselineScenario(browser, url);
    await duplicateScenario(browser, url);
    console.log(`PASS ${browserName} focused APKC listener DEX UI gate`);
  } catch (e) {
    console.error(`FAIL ${browserName} focused APKC listener DEX UI gate:`, e?.stack || e);
    console.error("Studio server excerpt:\n" + server.output().slice(-3000));
    process.exitCode = 1;
  } finally {
    try { if (browser) await browser.close(); } catch (_) {}
    server.proc.kill("SIGTERM");
  }
}
main().catch(e => { console.error(e?.stack || e); process.exitCode = 1; });
