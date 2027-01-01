// Oráculo de red del gate: no es código de la app ni una excepción a su CSP.
// Solo se excluyen solicitudes de arranque completas, de origen exacto, con
// iniciador y target observables. Una URL no absuelve otra petición de esa URL.
const rutas = new Set([
  "/hospedador.js", "/fs-fragmento.js", "/archivo-compartido.mjs", "/integridad-wasm.js",
  "/wasm_exec.js", "/wasm-manifest.json", "/apkc.wasm.gz", "/apkc.wasm",
]);
const funcionesMotor = new Map([
  ["/wasm-manifest.json", "ejecutar"], ["/apkc.wasm.gz", "entero"], ["/apkc.wasm", "entero"],
]);
export function rutaModuloDe(d) {
  try { return new URL(d.url).pathname; } catch { return ""; }
}
export function moduloArranqueValido(d, origen) {
  try {
    const u = new URL(d.url);
    if (u.origin !== origen || !rutas.has(u.pathname) || d.method !== "GET" ||
        d.status !== 200 || d.finishedTimestamp == null || d.failed) return false;
    const stack = d.initiatorStack || [];
    const inicio = (url, ruta) => {
      try { const v = new URL(url); return v.origin === origen && v.pathname === ruta; }
      catch { return false; }
    };
    if (d.tipoTarget === "service_worker") return stack.some(f => inicio(f.url, "/sw.js"));
    if (d.tipoTarget !== "worker") return false;
    const esperado = funcionesMotor.get(u.pathname);
    if (!esperado && inicio(d.initiatorUrl, "/hospedador.js")) return true;
    return stack.some(f => inicio(f.url, "/hospedador.js") && (!esperado || f.functionName === esperado));
  } catch { return false; }
}
export function separarArranque(solicitudes, origen) {
  const arranque = [], otros = [], espejos = [], vistos = new Set();
  const validos = solicitudes.filter(d => moduloArranqueValido(d, origen));
  // CDP can report the same SW bootstrap fetch as one pending root-page event.
  // Keep the existing exact /hospedador.js exception; never hide a completed
  // page request, a repeated mirror, a mismatched URL or a dependency request.
  const espejoValido = d => d.tipoTarget === "page" && d.method === "GET" &&
    rutaModuloDe(d) === "/hospedador.js" && d.status == null &&
    d.finishedTimestamp == null && !d.failed &&
    validos.some(sw => sw.tipoTarget === "service_worker" && sw.url === d.url);
  for (const d of solicitudes) {
    if (moduloArranqueValido(d, origen)) {
      const clave = d.tipoTarget + ":" + rutaModuloDe(d);
      if (vistos.has(clave)) { otros.push(d); continue; }
      vistos.add(clave); arranque.push(d);
    } else if (espejoValido(d) && espejos.length === 0) espejos.push(d);
    else otros.push(d);
  }
  return {arranque, espejos, otros};
}
