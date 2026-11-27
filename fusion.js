// Fusión de tres vías para texto: base (última versión de OPFS), nuestro (buffer local) y suyo
// (lo que guardó otra ventana). Los cambios que no se pisan se combinan; si dos ramas tocan las
// mismas líneas se devuelve conflicto y la interfaz decide.
//
// Es puro y se prueba en node; no conoce DOM, OPFS ni el editor.

const MAX_LINEAS = 2000;

// Parte el texto en líneas y separa el salto final. Un texto que termina en "\n" tiene tantas
// líneas como elementos preceden al vacío final; el salto se fusiona aparte para que una rama
// que solo lo añade no parezca haber insertado una línea adicional.
function partir(texto) {
  const s = String(texto === undefined || texto === null ? "" : texto);
  const pedazos = s.split("\n");
  const saltoFinal = s.length > 0 && s.endsWith("\n");
  if (saltoFinal) pedazos.pop();
  return { lineas: pedazos, saltoFinal };
}

function tablaLCS(base, otro) {
  const n = base.length, m = otro.length, ancho = m + 1;
  const lcs = new Uint32Array((n + 1) * ancho);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * ancho + j] = base[i] === otro[j]
        ? lcs[(i + 1) * ancho + j + 1] + 1
        : Math.max(lcs[(i + 1) * ancho + j], lcs[i * ancho + j + 1]);
    }
  }
  return { lcs, ancho };
}

// Devuelve tramos {ini, fin, lineas}: sustituye base[ini..fin) por lineas. El intervalo es
// semi-abierto; ini === fin es una inserción pura en el hueco anterior a base[ini].
function cambios(base, otro) {
  const { lcs, ancho } = tablaLCS(base, otro);
  let i = 0, j = 0, actual = null;
  const salida = [];
  const cerrar = () => {
    if (!actual) return;
    salida.push({ ini: actual.ini, fin: actual.ini + actual.borradas, lineas: actual.lineas });
    actual = null;
  };
  while (i < base.length || j < otro.length) {
    if (i < base.length && j < otro.length && base[i] === otro[j]) {
      cerrar();
      i++; j++;
    } else if (j >= otro.length ||
      (i < base.length && lcs[(i + 1) * ancho + j] >= lcs[i * ancho + j + 1])) {
      if (!actual) actual = { ini: i, fin: i, lineas: [], borradas: 0 };
      actual.borradas++;
      i++;
    } else {
      if (!actual) actual = { ini: i, fin: i, lineas: [], borradas: 0 };
      actual.lineas.push(otro[j]);
      j++;
    }
  }
  cerrar();
  return salida;
}

// Un tramo se parte en unidades mínimas: un reemplazo por cada par de líneas borrada e
// insertada, y lo que sobra como borrados sueltos o como una inserción al final del tramo.
// Así una edición que una rama expresa como inserción aislada y la otra como parte de un
// reemplazo recae en la misma unidad y se cuenta una sola vez.
function unidades(tramo) {
  const { ini, fin, lineas } = tramo;
  const borradas = fin - ini;
  const pareadas = Math.min(borradas, lineas.length);
  const salida = [];
  for (let k = 0; k < pareadas; k++) {
    salida.push({ ini: ini + k, fin: ini + k + 1, lineas: [lineas[k]], tipo: "cambio" });
  }
  if (lineas.length > pareadas) {
    salida.push({ ini: fin, fin, lineas: lineas.slice(pareadas), tipo: "insercion" });
  }
  for (let k = ini + pareadas; k < fin; k++) {
    salida.push({ ini: k, fin: k + 1, lineas: [], tipo: "borrado" });
  }
  return salida;
}

function combinar(base, nuestros, suyos) {
  const aceptadas = new Map();
  const conflictos = [];
  const todo = [
    ...nuestros.flatMap((h) => unidades(h).map((u) => ({ ...u, lado: "nuestro" }))),
    ...suyos.flatMap((h) => unidades(h).map((u) => ({ ...u, lado: "suyo" }))),
  ];
  for (const u of todo) {
    const anterior = aceptadas.get(u.ini);
    if (!anterior) {
      aceptadas.set(u.ini, u);
    } else if (u.tipo !== anterior.tipo ||
               JSON.stringify(u.lineas) !== JSON.stringify(anterior.lineas)) {
      // Misma posición, intenciones distintas: sí es solape real.
      conflictos.push({ ini: u.ini, fin: u.fin, lado: u.lado });
    }
    // Misma posición, mismo tipo y mismo contenido: la edición compartida se aplica una vez.
  }
  if (conflictos.length) return { conflicto: true, conflictos };

  const salida = [];
  let pos = 0;
  for (const u of [...aceptadas.values()].sort((a, b) => a.ini - b.ini || a.fin - b.fin)) {
    if (u.ini < pos) {
      conflictos.push({ ini: u.ini, fin: u.fin, lado: u.lado });
      continue;
    }
    salida.push(...base.slice(pos, u.ini));
    if (u.tipo !== "borrado") salida.push(...u.lineas);
    pos = u.fin;
  }
  if (conflictos.length) return { conflicto: true, conflictos };
  salida.push(...base.slice(pos));
  return { conflicto: false, texto: salida.join("\n") };
}

// El salto final solo tiene dos valores, así que si las ramas difieren una de las dos coincide
// con la base: gana la que cambió.
function saltoFusionado(base, nuestro, suyo) {
  if (nuestro === suyo || suyo === base) return nuestro;
  return suyo;
}

export function fusionar(base, nuestro, suyo) {
  const b = String(base === undefined || base === null ? "" : base);
  const o = String(nuestro === undefined || nuestro === null ? "" : nuestro);
  const s = String(suyo === undefined || suyo === null ? "" : suyo);
  if (o === b) return { estado: "suyo", texto: s };
  if (s === b) return { estado: "nuestro", texto: o };
  if (o === s) return { estado: "igual", texto: o };

  const B = partir(b), O = partir(o), S = partir(s);
  if (B.lineas.length > MAX_LINEAS || O.lineas.length > MAX_LINEAS ||
      S.lineas.length > MAX_LINEAS) {
    return { estado: "conflicto", texto: o, conflictos: [{ ini: 0, fin: B.lineas.length }] };
  }

  const combinado = combinar(B.lineas, cambios(B.lineas, O.lineas), cambios(B.lineas, S.lineas));
  if (combinado.conflicto) {
    return { estado: "conflicto", texto: o, conflictos: combinado.conflictos };
  }
  const salto = saltoFusionado(B.saltoFinal, O.saltoFinal, S.saltoFinal);
  return { estado: "auto", texto: combinado.texto + (salto ? "\n" : "") };
}

export default fusionar;
