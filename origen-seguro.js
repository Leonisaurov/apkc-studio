// Detector compartido del origen: recoge las peticiones y los websockets que ve un arnés CDP y
// dice si alguno salió del origen propio. Antes vivía dentro de `sonda-layout.js`, así que el arnés
// de la vista flotante no podía comprobar lo mismo sin copiar el patrón. Se extrae aquí con una
// exportación nominal: los dos arneses registran mensajes en su socket de debugger y al final
// imprimen su veredicto con la misma regla.
//
// El handshake de un websocket no siempre trae `webSocketCreated`: cuando no vimos la creación se
// cuenta el handshake para que un `wss://` ajeno no pase desapercibido (misma regla que
// `prueba-sitio.js`). Cuando sí la vimos, se cuenta una sola vez.

export function crearDetectorOrigen(origen) {
  const peticiones = [];
  const socketsCreados = new Set();
  const raiz = () => (typeof origen === "function" ? origen() : origen);

  function registrar(mensaje) {
    if (!mensaje || !mensaje.method) return;
    if (mensaje.method === "Network.requestWillBeSent") {
      peticiones.push(mensaje.params && mensaje.params.request ? mensaje.params.request.url : "");
      return;
    }
    if (mensaje.method === "Network.webSocketCreated") {
      const idSocket = mensaje.params && mensaje.params.requestId;
      const url = mensaje.params && mensaje.params.url;
      if (idSocket) socketsCreados.add(idSocket);
      if (url != null) peticiones.push(String(url));
      return;
    }
    if (mensaje.method === "Network.webSocketWillSendHandshakeRequest") {
      const idSocket = mensaje.params && mensaje.params.requestId;
      const url = mensaje.params && mensaje.params.request && mensaje.params.request.url;
      if (url != null && !(idSocket && socketsCreados.has(idSocket))) peticiones.push(String(url));
    }
  }

  function informe() {
    const ajenas = peticiones.filter((u) => u && !u.startsWith(String(raiz())));
    return {
      limpio: ajenas.length === 0,
      observadas: peticiones.length,
      ajenas: [...new Set(ajenas)].slice(0, 4),
    };
  }

  function informar() {
    const resultado = informe();
    console.log("[origen] " + (resultado.limpio ? "PASS" : "FAIL") + " — " +
      (resultado.limpio
        ? "ninguna petición ni websocket fuera del propio origen (" + resultado.observadas + " observadas)"
        : "peticiones o websockets fuera del origen: " + JSON.stringify(resultado.ajenas)));
    return resultado.limpio;
  }

  return { peticiones, registrar, informe, informar };
}
