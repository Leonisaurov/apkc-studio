// Sonda CDP de la Fase G: pinta con el pintor REAL servido en 8791 el JSON de
// `apkc preview` de F-Droid generado desde el pin vigente del emulador, y comprueba
// que ninguna petición sale del origen. No corre gates, no escribe en OPFS y no
// toca los ficheros de producción; solo añade un lienzo a la página.
//
// Uso:
//   node sonda-compose-g.mjs
// Salida: `~/.cache/apkc-web/compose-g/resultado-cdp.json`, el PNG del lienzo
// (`lienzo-compose-g.png`), la foto de la página (`pagina-compose-g.png`) y,
// como última línea, `jobs vivos: N` tras apagar el navegador y borrar el perfil.
// El proceso termina solo: la limpieza es explícita, no depende de `exit`.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { crearDetectorOrigen } from "./origen-seguro.js";

const ORIGEN = "http://127.0.0.1:8791";
const CACHE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "compose-g");
const JSON_PREVIA = path.join(CACHE, "fdroid.json");
const PERFIL = path.join(CACHE, "perfil-cdp-" + process.pid);
const CHROME = process.env.CHROME_BIN || "/usr/bin/chromium";
const esperar = (ms) => new Promise((resuelve) => setTimeout(resuelve, ms));

fs.mkdirSync(CACHE, { recursive: true });
if (!fs.existsSync(JSON_PREVIA)) throw new Error("falta " + JSON_PREVIA);

// El mismo shim de libsimdutf que usa `sonda-layout.js`: el chromium del sistema
// lo pide y no está en ldconfig. No se toca la configuración de nadie.
const CANDIDATOS_LIBS = [
  process.env.SHIMLIB,
  path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web-gate-final", "shimlib"),
  path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "shimlib"),
].filter((r) => r && fs.existsSync(r));
const LIBS = CANDIDATOS_LIBS.find((r) => fs.existsSync(path.join(r, "libsimdutf.so.36"))) || "";
const ENTORNO_NAVEGADOR = {
  ...process.env,
  LD_LIBRARY_PATH: LIBS
    ? (process.env.LD_LIBRARY_PATH ? process.env.LD_LIBRARY_PATH + ":" : "") + LIBS
    : (process.env.LD_LIBRARY_PATH || ""),
};

let navegador = null;
let conexion = null;
let salidaNavegador = "";

function matarNavegador() {
  if (navegador && navegador.exitCode === null) {
    try { navegador.kill("SIGKILL"); } catch (e) { /* ya murió */ }
  }
}

async function apagar() {
  try {
    if (conexion && conexion.readyState === WebSocket.OPEN) conexion.close();
  } catch (e) { /* el socket ya estaba cerrado */ }
  matarNavegador();
  for (let i = 0; i < 40 && navegador && navegador.exitCode === null; i++) await esperar(100);
  for (let i = 0; i < 8; i++) {
    try {
      fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      break;
    } catch (e) { await esperar(150); }
  }
}

// Comprobación posterior, hecha por la propia sonda: lista procesos reales, no
// restos del event loop. El pid de esta sonda se excluye porque sigue vivo al
// imprimir; el envoltorio `bash -c node …` no encaja con el patrón de argv.
function jobsVivos() {
  let lista = "";
  try {
    lista = execFileSync("ps", ["-eo", "pid,args"], { encoding: "utf8" });
  } catch (e) { return [{ pid: -1, args: "ps no disponible: " + e.message }]; }
  return lista.split("\n").map((linea) => {
    const pid = Number(linea.trim().split(/\s+/)[0]);
    const args = linea.trim().replace(/^\d+\s+/, "");
    return { pid, args };
  }).filter((x) => Number.isFinite(x.pid) && x.pid !== process.pid &&
    (x.args.includes(PERFIL) || /(^|\/)node\s+\S*sonda-compose-g\.mjs/.test(x.args)));
}

function terminar(codigo, vivos) {
  const lineas = vivos.map((x) => "  pid " + x.pid + ": " + x.args.slice(0, 140));
  process.stdout.write("jobs vivos: " + vivos.length + "\n" + lineas.join("\n") +
    (lineas.length ? "\n" : ""), () => process.exit(codigo));
}

async function principal() {
  let codigo = 0;
  try {
    navegador = spawn(CHROME, [
      "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
      "--disable-dev-shm-usage", "--remote-allow-origins=*",
      "--no-first-run", "--disable-extensions", "--disable-sync",
      "--window-size=1200,900", "--user-data-dir=" + PERFIL,
      "--remote-debugging-port=0", ORIGEN + "/",
    ], { stdio: ["ignore", "pipe", "pipe"], env: ENTORNO_NAVEGADOR });
    navegador.stderr.on("data", (d) => { salidaNavegador += d.toString(); });

    let objetivoPagina = null;
    for (let i = 0; i < 120; i++) {
      if (navegador.exitCode !== null) {
        throw new Error("chromium cerró antes del debugger:\n" + salidaNavegador.slice(0, 800));
      }
      try {
        const puerto = Number(fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8").split("\n")[0]);
        const lista = await (await fetch("http://127.0.0.1:" + puerto + "/json/list")).json();
        const pagina = lista.find((t) => t.type === "page" && t.url.startsWith(ORIGEN));
        if (pagina) { objetivoPagina = pagina; break; }
      } catch (e) { /* aún no escucha */ }
      await esperar(250);
    }
    if (!objetivoPagina) throw new Error("chromium no abrió la página:\n" + salidaNavegador.slice(0, 800));

    const detector = crearDetectorOrigen(ORIGEN);
    conexion = new WebSocket(objetivoPagina.webSocketDebuggerUrl);
    await new Promise((resuelve, rechaza) => {
      conexion.onopen = resuelve;
      conexion.onerror = () => rechaza(new Error("websocket de CDP falló"));
    });
    let correlativo = 0;
    const pendientes = new Map();
    conexion.addEventListener("message", (evento) => {
      const mensaje = JSON.parse(evento.data);
      if (mensaje.id && pendientes.has(mensaje.id)) {
        pendientes.get(mensaje.id)(mensaje);
        pendientes.delete(mensaje.id);
      }
      detector.registrar(mensaje);
    });
    const exec = (method, params) => new Promise((resuelve) => {
      const id = ++correlativo;
      pendientes.set(id, resuelve);
      conexion.send(JSON.stringify({ id, method, params: params || {} }));
    });
    const evaluar = async (cuerpo) => {
      const respuesta = await exec("Runtime.evaluate", {
        expression: "(async () => {" + cuerpo + "})()",
        awaitPromise: true, returnByValue: true,
      });
      const excepcion = respuesta.result && respuesta.result.exceptionDetails;
      if (excepcion) {
        throw new Error(String((excepcion.exception && excepcion.exception.description) ||
          excepcion.text || "excepción en la página").slice(0, 600));
      }
      return respuesta.result.result.value;
    };

    await exec("Page.enable");
    await exec("Network.enable");
    await exec("Runtime.enable");
    // Recarga SIN ignoreCache: el service worker servido por 8791 decide qué
    // versión del pintor corre. Lo medido es exactamente esa versión.
    await exec("Page.reload", {});

    let listo = false;
    for (let i = 0; i < 120; i++) {
      try {
        listo = await evaluar(`
          return document.readyState === "complete" && typeof PREVIA_PANEL !== "undefined" &&
            typeof window.__sondaComposeG === "undefined";
        `);
        if (listo) break;
      } catch (e) { /* la recarga cambió el contexto */ }
      await esperar(300);
    }
    if (!listo) throw new Error("la página de 8791 no quedó lista tras Page.reload");
    await evaluar("window.__sondaComposeG = 1; return true;");

    const crudo = fs.readFileSync(JSON_PREVIA, "utf8");
    const modulo = await evaluar(`
      const pv = await import("/vista-previa.js");
      const pp = await import("/previa-panel.js");
      window.__sondaModulos = {
        vistaPrevia: "/vista-previa.js",
        previaPanel: "/previa-panel.js",
        exportaTextoDelModelo: typeof pv.textoDelModelo === "function",
        exportaColorParaPintar: typeof pv.colorParaPintar === "function",
        exportaModeloParaEmulador: typeof pp.modeloParaEmulador === "function",
        textoCompose: pv.textoDelModelo({ layout: "compose:org.fdroid.MainActivity",
          nodos: 5, pantalla: { ancho: 360, alto: 640 } }),
      };
      window.__sondaModelo = ${JSON.stringify(crudo)};
      return window.__sondaModulos;
    `);
    if (!modulo.exportaTextoDelModelo || !modulo.exportaColorParaPintar ||
        !modulo.exportaModeloParaEmulador) {
      throw new Error("el pintor servido no expone las funciones contratadas: " + JSON.stringify(modulo));
    }

    const pintado = await evaluar(`
      const pv = await import("/vista-previa.js");
      const pp = await import("/previa-panel.js");
      const modelo = JSON.parse(window.__sondaModelo);
      let lienzo = document.getElementById("compose-g-lienzo");
      if (!lienzo) {
        lienzo = document.createElement("canvas");
        lienzo.id = "compose-g-lienzo";
        lienzo.style.cssText = "position:fixed;left:0;bottom:0;width:360px;height:640px;z-index:99999;background:#222";
        document.body.appendChild(lienzo);
      }
      const escalado = pp.modeloParaEmulador(modelo, modelo.pantalla.ancho, modelo.pantalla.alto);
      const resumen = pv.pintarModelo(lienzo, escalado,
        { ancho: modelo.pantalla.ancho, alto: modelo.pantalla.alto });
      // H1: las tres cabeceras medidas del cell tienen que leerse en UNA línea. El pintor
      // prepara lineas en el modelo devuelto por pintarModelo, así que se cuenta aquí,
      // con la fuente real del lienzo, no a ojo sobre la captura.
      const etiquetas = [];
      for (const { nodo } of pv.nodosAplanados(resumen.modelo || escalado)) {
        const texto = nodo.texto || nodo.textoDinamico;
        if (!["F-Droid", "New apps", "Recently updated"].includes(texto)) continue;
        etiquetas.push({ texto, lineas: (nodo.lineas || []).length,
          ancho: nodo.rect ? nodo.rect.ancho : null });
      }
      return {
        resumen,
        etiquetas,
        textoDelModelo: pv.textoDelModelo(escalado),
        dataUrl: lienzo.toDataURL("image/png"),
        ancho: lienzo.width, alto: lienzo.height,
        crossOriginIsolated,
        href: location.href,
      };
    `);
    fs.writeFileSync(path.join(CACHE, "lienzo-compose-g.png"),
      Buffer.from(String(pintado.dataUrl).split(",")[1], "base64"));
    const foto = await exec("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    if (foto.result && foto.result.data) {
      fs.writeFileSync(path.join(CACHE, "pagina-compose-g.png"),
        Buffer.from(foto.result.data, "base64"));
    }
    delete pintado.dataUrl;
    const informeOrigen = detector.informe();
    const resultado = {
      origen: ORIGEN,
      json: JSON_PREVIA,
      modulo,
      pintado,
      origenRed: informeOrigen,
      png: path.join(CACHE, "lienzo-compose-g.png"),
      pagina: path.join(CACHE, "pagina-compose-g.png"),
    };
    fs.writeFileSync(path.join(CACHE, "resultado-cdp.json"), JSON.stringify(resultado, null, 2));
    console.log("módulos: " + JSON.stringify(modulo));
    console.log("pintado: " + JSON.stringify(pintado));
    console.log("[origen] " + (informeOrigen.limpio ? "PASS" : "FAIL") + " — " +
      JSON.stringify(informeOrigen));
    console.log("PNG: " + resultado.png);
    const partidas = (pintado.etiquetas || []).filter((e) => e.lineas !== 1);
    if (partidas.length) {
      console.log("FALLO etiquetas de Compose partidas: " + JSON.stringify(partidas));
      codigo = 1;
    } else {
      console.log("ok etiquetas de Compose en una línea: " + JSON.stringify(pintado.etiquetas));
    }
    if (!informeOrigen.limpio) codigo = 1;
  } catch (error) {
    codigo = 1;
    console.error("sonda-compose-g: " + (error && error.message ? error.message : String(error)));
  } finally {
    await apagar();
    const vivos = jobsVivos();
    if (vivos.length) codigo = 1;
    terminar(codigo, vivos);
  }
}

for (const señal of ["SIGINT", "SIGTERM"]) {
  process.on(señal, () => {
    apagar().then(() => terminar(1, jobsVivos()));
  });
}

principal();
