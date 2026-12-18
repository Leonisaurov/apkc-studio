const { chromium } = require("playwright");
const { createServer } = require("node:http");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");

(async () => {
  const prefix = "/apkc-studio/tango/";
  const bytes = readFileSync(__dirname + "/dist/tango-usb.mjs");
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    if (req.url === prefix) {
      res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'none'");
      res.setHeader("Permissions-Policy", "usb=()");
      res.setHeader("Content-Type", "text/html");
      return res.end("<!doctype html><title>Tango USB audit</title><button>Elegir dispositivo</button><output></output>");
    }
    if (req.url === prefix + "tango-usb.mjs") {
      res.setHeader("Content-Type", "text/javascript");
      return res.end(bytes);
    }
    res.writeHead(404).end();
  });
  await new Promise(ok => server.listen(0, "127.0.0.1", ok));
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROME, headless:true});
    const page = await browser.newPage();
    const errors = [];
    const external = [];
    const url = "http://127.0.0.1:" + server.address().port + prefix;
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      if ([url, url + "tango-usb.mjs"].includes(route.request().url())) return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    await page.goto(url);
    const result = await page.evaluate(async () => {
      for (const [obj, name] of [[navigator, "usb"], [window, "indexedDB"]]) {
        Object.defineProperty(obj, name, {configurable:true,get(){throw Error("Acceso inesperado: " + name);}});
      }
      const modulo = await import("./tango-usb.mjs");
      const adaptador = modulo.crearAdaptadorTango();
      const puente = modulo.crearTangoUsb();
      return [Object.keys(modulo), Object.keys(adaptador), Object.keys(puente)];
    });
    assert.deepEqual(result, [["crearAdaptadorTango", "crearTangoUsb"], ["vincular", "abrir"], ["seleccionar", "cerrar", "abrirInstalacion"]]);
    await page.evaluate(async () => {
      let peticiones = 0;
      Object.defineProperty(navigator, "usb", {configurable:true,value:{
        requestDevice({filters}) {
          if (!navigator.userActivation.isActive) throw Error("sin gesto");
          if (!filters.some(f => f.classCode === 255 && f.subclassCode === 66 && f.protocolCode === 1)) {
            throw Error("filtro ADB ausente");
          }
          peticiones++;
          return Promise.reject(new DOMException("elección cancelada", "NotFoundError"));
        },
      }});
      const {crearTangoUsb} = await import("./tango-usb.mjs");
      const puente = crearTangoUsb();
      const boton = document.querySelector("button");
      boton.addEventListener("click", async evento => {
        const {estado} = await puente.seleccionar(evento);
        document.querySelector("output").value = estado + ":" + peticiones;
      });
      boton.click();
    });
    await page.waitForFunction(() => document.querySelector("output").value === "requiere-gesto:0");
    await page.getByRole("button").click();
    await page.waitForFunction(() => document.querySelector("output").value === "cancelado:1");
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, [prefix, prefix + "tango-usb.mjs"]);
    console.log("PASS: importación estática, CSP restrictiva, sin red externa, hardware ni IndexedDB; filtro ADB y gesto reales contra WebUSB simulado");
  } finally {
    await browser?.close();
    await new Promise(ok => server.close(ok));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
