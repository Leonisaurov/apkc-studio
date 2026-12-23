// Árbol de deshacer por documento. Cada nodo guarda un delta contra su padre (o un checkpoint
// completo cada cierto nivel), de modo que 200 versiones de un fichero no son 200 copias.
//
// - Se agrupa una edición cada pausa de tecleo; no hay un nodo por tecla.
// - Deshacer + escribir crea una rama nueva; las ramas anteriores se conservan.
// - Persistencia en IndexedDB, por ventana y ruta. La ventana sale de sessionStorage en pestana.js.
// - Podar elimina hojas antiguas, nunca la raíz ni los ancestros del nodo actual.
//
// Es un script clásico para no romper el orden actual del sitio; exporta lo puro para node.
export const Historial = (() => {
  const VERSION = 1;
  const MAX_NODOS = 240;
  const MAX_BYTES = 4 * 1024 * 1024;
  const CHECKPOINT_CADA = 24;

  function crear(ruta, texto) {
    const ahora = Date.now();
    const raiz = {
      id: "n1", p: null, h: [], c: String(texto || ""), ts: ahora,
      au: "local", a: [0, 0], s: [0, 0],
    };
    return {
      v: VERSION, ruta, raiz: "n1", actual: "n1", next: 2,
      nodos: { n1: raiz }, cache: raiz.c,
    };
  }

  // Delta mínimo entre dos textos: un solo tramo, que cubre la edición agrupada habitual.
  function delta(antes, despues) {
    const a = String(antes || ""), b = String(despues || "");
    let i = 0;
    const max = Math.min(a.length, b.length);
    while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i++;
    let finA = a.length, finB = b.length;
    while (finA > i && finB > i && a.charCodeAt(finA - 1) === b.charCodeAt(finB - 1)) {
      finA--; finB--;
    }
    return { i, b: finA - i, s: b.slice(i, finB) };
  }

  function profundidad(arbol, id) {
    let n = arbol.nodos[id], d = 0;
    while (n && n.p) { n = arbol.nodos[n.p]; d++; }
    return d;
  }

  // Reconstruye el texto de un nodo subiendo hasta el checkpoint más cercano y aplicando deltas.
  function textoDe(arbol, id) {
    if (!arbol || !arbol.nodos[id]) return "";
    const camino = [];
    let n = arbol.nodos[id];
    while (n) {
      camino.push(n);
      if (n.c !== undefined) break;
      n = arbol.nodos[n.p];
    }
    let texto = n && n.c !== undefined ? n.c : "";
    for (let i = camino.length - 1; i >= 0; i--) {
      const nodo = camino[i];
      if (nodo.c !== undefined || !nodo.d) continue;
      texto = texto.slice(0, nodo.d.i) + nodo.d.s + texto.slice(nodo.d.i + nodo.d.b);
    }
    return texto;
  }

  function agregar(arbol, texto, opciones) {
    if (!arbol) return null;
    const padre = arbol.nodos[arbol.actual];
    if (!padre) return null;
    const nuevoTexto = String(texto === undefined ? "" : texto);
    const antes = arbol.cache !== undefined ? arbol.cache : textoDe(arbol, arbol.actual);
    if (antes === nuevoTexto) return null;
    const d = delta(antes, nuevoTexto);
    const nivel = profundidad(arbol, arbol.actual);
    const checkpoint = d.s.length > Math.max(2048, antes.length * 0.6) ||
      (nivel > 0 && nivel % CHECKPOINT_CADA === 0);
    const id = "n" + arbol.next++;
    const nodo = {
      id, p: arbol.actual, h: [], ts: Date.now(),
      au: (opciones && opciones.autor) || "local",
      a: (opciones && opciones.seleccion) || [0, 0],
      s: (opciones && opciones.scroll) || [0, 0],
      ...(["none","forward","backward"].includes(opciones?.direccion) ? {dir:opciones.direccion} : {}),
    };
    if (checkpoint) nodo.c = nuevoTexto;
    else nodo.d = d;
    padre.h.push(id);
    arbol.nodos[id] = nodo;
    arbol.actual = id;
    arbol.cache = nuevoTexto;
    podar(arbol);
    return id;
  }

  function deshacer(arbol) {
    if (!arbol) return null;
    const nodo = arbol.nodos[arbol.actual];
    if (!nodo || !nodo.p) return null;
    arbol.actual = nodo.p;
    arbol.cache = textoDe(arbol, arbol.actual);
    return arbol.nodos[arbol.actual];
  }

  function rehacer(arbol) {
    if (!arbol) return null;
    const nodo = arbol.nodos[arbol.actual];
    if (!nodo || !nodo.h.length) return null;
    arbol.actual = nodo.h[nodo.h.length - 1];
    arbol.cache = textoDe(arbol, arbol.actual);
    return arbol.nodos[arbol.actual];
  }

  function restaurar(arbol, id) {
    if (!arbol || !arbol.nodos[id]) return null;
    arbol.actual = id;
    arbol.cache = textoDe(arbol, id);
    return arbol.nodos[id];
  }

  function recorrer(arbol) {
    if (!arbol || !arbol.nodos[arbol.raiz]) return [];
    const salida = [];
    const visitar = (id, nivel) => {
      const nodo = arbol.nodos[id];
      if (!nodo) return;
      salida.push({ ...nodo, nivel });
      for (const hijo of nodo.h || []) visitar(hijo, nivel + 1);
    };
    visitar(arbol.raiz, 0);
    return salida;
  }

  function caminoActual(arbol) {
    const camino = new Set();
    let n = arbol && arbol.nodos[arbol.actual];
    while (n) { camino.add(n.id); n = n.p ? arbol.nodos[n.p] : null; }
    return camino;
  }

  function peso(arbol) {
    let bytes = 0;
    for (const nodo of Object.values(arbol.nodos || {})) {
      bytes += 48;
      if (nodo.c) bytes += nodo.c.length * 2;
      else if (nodo.d) bytes += (nodo.d.s || "").length * 2 + 16;
    }
    return bytes;
  }

  // Si toda la historia es una cadena larga, no hay hojas que podar. Se re-enraíza en un
  // checkpoint de la propia cadena: se pierde lo más antiguo, no lo reciente.
  function rebase(arbol) {
    const camino = [];
    let n = arbol.nodos[arbol.actual];
    while (n) { camino.push(n); n = n.p ? arbol.nodos[n.p] : null; }
    camino.reverse();
    if (camino.length <= MAX_NODOS - 10) return;
    const desde = Math.max(1, camino.length - (MAX_NODOS - 10));
    const nuevo = camino[desde];
    if (!nuevo.c) {
      nuevo.c = textoDe(arbol, nuevo.id);
      delete nuevo.d;
    }
    if (nuevo.p) {
      const padre = arbol.nodos[nuevo.p];
      if (padre) padre.h = padre.h.filter((id) => id !== nuevo.id);
    }
    nuevo.p = null;
    arbol.raiz = nuevo.id;
    const vivos = new Set();
    const visitar = (id) => {
      const nodo = arbol.nodos[id];
      if (!nodo) return;
      vivos.add(id);
      for (const hijo of nodo.h || []) visitar(hijo);
    };
    visitar(nuevo.id);
    for (const id of Object.keys(arbol.nodos)) if (!vivos.has(id)) delete arbol.nodos[id];
  }

  function podar(arbol) {
    if (!arbol) return;
    rebase(arbol);
    const camino = caminoActual(arbol);
    let nodos = Object.keys(arbol.nodos).length;
    let bytes = peso(arbol);
    while (nodos > MAX_NODOS || bytes > MAX_BYTES) {
      let victima = null;
      for (const nodo of Object.values(arbol.nodos)) {
        if (!nodo.h.length && nodo.p && !camino.has(nodo.id)) {
          if (!victima || nodo.ts < victima.ts) victima = nodo;
        }
      }
      if (!victima) break;
      const padre = arbol.nodos[victima.p];
      if (padre) padre.h = padre.h.filter((id) => id !== victima.id);
      delete arbol.nodos[victima.id];
      nodos--;
      bytes = peso(arbol);
    }
  }

  // Un árbol persistido es dato ajeno: puede venir de una versión antigua, de una escritura a
  // medias o de una clave editada a mano. Antes de aceptarlo se comprueba que es un árbol cerrado:
  // ids íntegros, `next` por encima de todos los ids (si no, el próximo `agregar` sobrescribe un
  // nodo vivo), una sola raíz (la declarada) que es checkpoint, padres y hijos recíprocos, todos
  // los nodos alcanzables desde la raíz, sin ciclos en `p` ni en `h` y con el actual dentro.
  // Además se comprueba la semántica: cada delta debe caber en el texto reconstruido de su padre,
  // porque un `d.i + d.b` mayor que esa longitud recorta la cola en silencio al restaurar.
  // Ningún bucle sigue un puntero sin controlar: cada recorrido lleva su conjunto de vistos, así
  // que un árbol malformado se rechaza sin lanzar ni colgar.
  function validarArbol(arbol) {
    if (!arbol || typeof arbol !== "object" || Array.isArray(arbol)) return false;
    if (arbol.v !== VERSION) return false;
    if (!Number.isInteger(arbol.next) || arbol.next < 2) return false;
    if (typeof arbol.raiz !== "string" || typeof arbol.actual !== "string") return false;
    const nodos = arbol.nodos;
    if (!nodos || typeof nodos !== "object" || Array.isArray(nodos)) return false;

    let maxId = 0;
    const ids = Object.keys(nodos);
    for (const id of ids) {
      if (!/^n\d+$/.test(id)) return false;
      const nodo = nodos[id];
      if (!nodo || typeof nodo !== "object" || Array.isArray(nodo)) return false;
      if (nodo.id !== id) return false;
      const numero = Number(id.slice(1));
      if (numero > maxId) maxId = numero;
      if (nodo.p !== null && typeof nodo.p !== "string") return false;
      if (!Array.isArray(nodo.h)) return false;
      if (typeof nodo.c !== "string") {
        const d = nodo.d;
        if (!d || typeof d !== "object" || Array.isArray(d) ||
            !Number.isInteger(d.i) || d.i < 0 ||
            !Number.isInteger(d.b) || d.b < 0 || typeof d.s !== "string") {
          return false;
        }
      }
    }
    if (arbol.next <= maxId) return false;
    if (!nodos[arbol.raiz] || !nodos[arbol.actual]) return false;

    // La raíz es el único nodo sin padre y lleva el texto completo; las cadenas de deltas tienen
    // así un checkpoint del que partir al reconstruir cualquier nodo.
    if (nodos[arbol.raiz].p !== null || typeof nodos[arbol.raiz].c !== "string") return false;
    let sinPadre = 0;
    for (const id of ids) if (nodos[id].p === null) sinPadre++;
    if (sinPadre !== 1) return false;

    // Subida por `p` desde cada nodo: termina en la raíz, sin repetir ningún id y pasando siempre
    // por padres declarados. El conjunto de vistos corta cualquier ciclo antes de dar dos vueltas.
    for (const id of ids) {
      const vistos = new Set();
      let actual = id;
      while (actual !== null) {
        if (vistos.has(actual)) return false;
        vistos.add(actual);
        const nodo = nodos[actual];
        if (!nodo) return false;
        actual = nodo.p;
      }
      if (!vistos.has(arbol.raiz)) return false;
    }

    // Bajada por `h` desde la raíz: visita cada nodo una sola vez, todos los hijos existen y
    // apuntan de vuelta a su padre. Esto descarta ciclos en `h`, hijos huérfanos y ramas sueltas.
    const alcanzables = new Set();
    const pila = [arbol.raiz];
    while (pila.length) {
      const id = pila.pop();
      if (alcanzables.has(id)) return false;
      const nodo = nodos[id];
      if (!nodo) return false;
      alcanzables.add(id);
      for (const hijo of nodo.h) {
        if (typeof hijo !== "string" || !nodos[hijo] || nodos[hijo].p !== id) return false;
        pila.push(hijo);
      }
    }
    if (alcanzables.size !== ids.length) return false;
    if (!alcanzables.has(arbol.actual)) return false;

    // La reciprocidad se exige en los dos sentidos: si un nodo dice `p: padre`, su id tiene que
    // estar en `h` de ese padre. Sin esto, `rebase` recorre solo `h` y puede borrar el nodo actual
    // junto con todas sus versiones, dejando `actual` apuntando a un id inexistente.
    for (const id of ids) {
      const padre = nodos[id].p;
      if (padre !== null && !nodos[padre].h.includes(id)) return false;
    }

    // Coherencia de los deltas. Se baja desde la raíz reconstruyendo el texto de cada nodo: un
    // checkpoint aporta el suyo, un delta debe reemplazar un tramo que exista en el texto del
    // padre. `textoDe` usa `slice`, que calla cuando el tramo se pasa de largo, así que sin esta
    // guarda un `d.b` inflado pierde la cola del documento sin lanzar ni avisar.
    const textos = new Map([[arbol.raiz, nodos[arbol.raiz].c]]);
    const pendientes = [arbol.raiz];
    while (pendientes.length) {
      const id = pendientes.pop();
      const texto = textos.get(id);
      for (const hijo of nodos[id].h) {
        const nodo = nodos[hijo];
        if (typeof nodo.c === "string") {
          textos.set(hijo, nodo.c);
        } else {
          const d = nodo.d;
          if (d.i + d.b > texto.length) return false;
          textos.set(hijo, texto.slice(0, d.i) + d.s + texto.slice(d.i + d.b));
        }
        pendientes.push(hijo);
      }
      textos.delete(id);
    }
    return true;
  }

  // --- IndexedDB ---------------------------------------------------------------------------
  let dbPromesa = null;
  function abrirDB() {
    if (dbPromesa) return dbPromesa;
    dbPromesa = new Promise((resolver) => {
      try {
        if (typeof indexedDB === "undefined") return resolver(null);
        const peticion = indexedDB.open("apkc-studio-historial", 1);
        peticion.onupgradeneeded = () => {
          const db = peticion.result;
          if (!db.objectStoreNames.contains("arboles")) {
            db.createObjectStore("arboles", { keyPath: "clave" });
          }
        };
        peticion.onsuccess = () => resolver(peticion.result);
        peticion.onerror = () => resolver(null);
      } catch (e) { resolver(null); }
    });
    return dbPromesa;
  }

  const clave = (ventana, ruta) => String(ventana || "v0") + "|" + String(ruta || "");
  const transaccion = (db, modo) => db.transaction("arboles", modo).objectStore("arboles");

  async function cargar(ventana, ruta) {
    const db = await abrirDB();
    if (!db) return null;
    return new Promise((resolver) => {
      try {
        const peticion = transaccion(db, "readonly").get(clave(ventana, ruta));
        peticion.onsuccess = () => {
          const dato = peticion.result;
          const arbol = dato && dato.arbol;
          if (!validarArbol(arbol)) {
            resolver(null); return;
          }
          // cache no se persiste: se recalcula al usar el árbol
          delete arbol.cache;
          resolver(arbol);
        };
        peticion.onerror = () => resolver(null);
      } catch (e) { resolver(null); }
    });
  }

  async function guardar(ventana, arbol) {
    const db = await abrirDB();
    if (!db || !arbol) return false;
    return new Promise((resolver) => {
      try {
        const copia = { ...arbol };
        delete copia.cache;                    // se reconstruye; no ocupa espacio
        const peticion = transaccion(db, "readwrite").put({
          clave: clave(ventana, arbol.ruta), ruta: arbol.ruta,
          ventana, actualizado: Date.now(), arbol: copia,
        });
        peticion.onsuccess = () => resolver(true);
        peticion.onerror = () => resolver(false);
      } catch (e) { resolver(false); }
    });
  }

  async function borrar(ventana, ruta) {
    const db = await abrirDB();
    if (!db) return false;
    return new Promise((resolver) => {
      try {
        const peticion = transaccion(db, "readwrite").delete(clave(ventana, ruta));
        peticion.onsuccess = () => resolver(true);
        peticion.onerror = () => resolver(false);
      } catch (e) { resolver(false); }
    });
  }

  async function renombrar(ventana, de, a) {
    const arbol = await cargar(ventana, de);
    if (!arbol) return false;
    arbol.ruta = a;
    const guardado = await guardar(ventana, arbol);
    if (guardado) await borrar(ventana, de);
    return guardado;
  }

  // Mueve todas las historias de una carpeta o fichero en una sola pasada, sin depender de que
  // el documento esté abierto.
  async function renombrarBajo(ventana, de, a) {
    const db = await abrirDB();
    if (!db) return false;
    // B6: un prefijo de texto remapea `/resguardo/Main.java` al renombrar `/res`. Exigimos que
    // lo que sigue al prefijo sea el final de la clave o un separador `/`, igual que hace
    // `pestana.js` con los documentos; la raíz (`/`) es el único prefijo sin separador propio.
    const origen = String(de).replace(/\/+$/, "") || "/";
    const destino = String(a).replace(/\/+$/, "");
    const esRaiz = origen === "/";
    const prefijo = String(ventana) + "|" + origen;
    return new Promise((resolver) => {
      try {
        const almacen = transaccion(db, "readwrite");
        const peticion = almacen.getAll();
        peticion.onsuccess = () => {
          for (const dato of peticion.result || []) {
            const claveVieja = String(dato.clave);
            if (!claveVieja.startsWith(prefijo)) continue;
            const sufijo = claveVieja.slice(prefijo.length);
            if (sufijo && !esRaiz && !sufijo.startsWith("/")) continue;
            // `destino` ya llegó sin la barra final, así que el separador va en `sufijo`
            const nuevaRuta = esRaiz ? "/" + sufijo : destino + sufijo;
            dato.clave = String(ventana) + "|" + nuevaRuta;
            dato.ruta = nuevaRuta;
            dato.arbol.ruta = nuevaRuta;
            almacen.put(dato);
            almacen.delete(claveVieja);
          }
        };
        const tx = almacen.transaction;
        tx.oncomplete = () => resolver(true);
        tx.onerror = () => resolver(false);
      } catch (e) { resolver(false); }
    });
  }

  async function limpiar(ventana) {
    const db = await abrirDB();
    if (!db) return false;
    return new Promise((resolver) => {
      try {
        const almacen = transaccion(db, "readwrite");
        const peticion = almacen.getAllKeys();
        peticion.onsuccess = () => {
          for (const k of peticion.result || []) {
            if (String(k).startsWith(String(ventana) + "|")) almacen.delete(k);
          }
        };
        const tx = almacen.transaction;
        tx.oncomplete = () => resolver(true);
        tx.onerror = () => resolver(false);
      } catch (e) { resolver(false); }
    });
  }

  return {
    crear, delta, agregar, deshacer, rehacer, restaurar,
    textoDe, recorrer, caminoActual, podar, peso, validarArbol,
    cargar, guardar, borrar, renombrar, renombrarBajo, limpiar,
    MAX_NODOS, MAX_BYTES,
  };
})();

if (typeof window !== "undefined") window.Historial = Historial;
