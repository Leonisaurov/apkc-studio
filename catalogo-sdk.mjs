// Catálogo puro de los android.jar que Studio sabe reconocer: descriptores normalizados por
// API, proveedor y revisión, con la huella que los identifica y la procedencia que los separa.
// No lee DOM, OPFS ni red: solo datos inmutables y funciones de consulta/migración. La UI y el
// hospedador deciden cuándo preparar, guardar o migrar; aquí no se escribe nada.

export const PROVEEDORES_SDK = Object.freeze(["google", "apkc"]);
export const ESTADOS_COBERTURA = Object.freeze(["oficial", "parcial", "no-medida"]);
export const ESTADOS_CAPACIDAD = Object.freeze(["medida", "no-medida"]);

export const GUIA_JAR_27 = "https://github.com/Leonisaurov/apkc-web/blob/d6b7162b7b2d4fe0a56af20374d0884807481c8d/tools/androidjar/README.md#api-27-a-33-compilaci%C3%B3n-local";
export const GUIA_JAR_28 = "https://github.com/Leonisaurov/apkc-web/blob/884d5703adbb26e45c948803645cb59bb4e451f7/tools/androidjar/README.md#proyecci%C3%B3n-optativa-de-m%C3%A9todos-nfc-para-api-28";
export const GUIA_JAR_12 = "https://github.com/Leonisaurov/apkc-web/blob/6942b856b966c71e11accc957c20ab88459e186f/tools/androidjar/README.md#cierre-de-firmas-p%C3%BAblicas-de-android-12-y-12l-perfiles-opcionales";

// Plataformas que ofrece el selector actual y su ruta legacy en OPFS. La 34 conserva
// /sdk/android.jar como alias histórico; el resto usa /sdk/android-<api>.jar.
export const PLATAFORMAS_SDK = Object.freeze({
  "27": Object.freeze({ api: 27, codename: "8.1", ruta: "/sdk/android-27.jar", paquete: "platform-27_r03.zip", guia: GUIA_JAR_27 }),
  "28": Object.freeze({ api: 28, codename: "9", ruta: "/sdk/android-28.jar", paquete: "platform-28_r06.zip", guia: GUIA_JAR_28 }),
  "29": Object.freeze({ api: 29, codename: "10", ruta: "/sdk/android-29.jar", paquete: "platform-29_r05.zip" }),
  "30": Object.freeze({ api: 30, codename: "11", ruta: "/sdk/android-30.jar", paquete: "platform-30_r03.zip" }),
  "31": Object.freeze({ api: 31, codename: "12", ruta: "/sdk/android-31.jar", paquete: "platform-31_r01.zip", guia: GUIA_JAR_12 }),
  "32": Object.freeze({ api: 32, codename: "12.1", ruta: "/sdk/android-32.jar", paquete: "platform-32_r01.zip", guia: GUIA_JAR_12 }),
  "33": Object.freeze({ api: 33, codename: "13", ruta: "/sdk/android-33.jar", paquete: "platform-33-ext3_r03.zip" }),
  "34": Object.freeze({ api: 34, codename: "14", ruta: "/sdk/android.jar", paquete: "platform-34-ext7_r03.zip" }),
  "35": Object.freeze({ api: 35, codename: "15", ruta: "/sdk/android-35.jar", paquete: "platform-35_r02.zip" }),
});

const RE_SHA256 = /^[0-9a-f]{64}$/;
const RE_PROVEEDOR = /^(google|apkc)$/;

function ficha(entrada) {
  const cobertura = Object.freeze({ ...entrada.cobertura });
  const capacidades = Object.freeze({ ...entrada.capacidades });
  return Object.freeze({ ...entrada, cobertura, capacidades });
}

// Google: paquete oficial de repository2-1/2-3 y android.jar extraído; la licencia de la SDK
// no permite redistribuirlo. APKC: JAR propio generado desde fuentes AOSP o firmas públicas
// históricas, con la cobertura parcial que ya declaraba Studio. Las capacidades solo afirman
// lo medido: hoy la identificación por huella; compilar queda como no-medida en este registro.
const COBERTURA_GOOGLE = (api) => ({
  tipo: "sdk-oficial",
  estado: "oficial",
  nota: "android.jar oficial de Google para compilar con API " + api,
});
const COBERTURA_APKC = (api, nota) => ({
  tipo: "stub-publico-aosp",
  estado: "parcial",
  nota: nota || ("API " + api + ": JAR propio de APKC desde fuentes AOSP; solo API pública"),
});
const CAPACIDADES_BASE = { identificarPorHuella: "medida", compilar: "no-medida" };
const LICENCIA_GOOGLE = "Sujeto a los términos de licencia de la SDK de Android (Google); el JAR no se versiona";
const LICENCIA_APKC = "Apache-2.0 y avisos AOSP; ver NOTICE del JAR";
const FUENTE_APKC = "AOSP/APKC tools/androidjar";

function normalizarApi(valor) {
  if (Number.isInteger(valor) && valor >= 1) return valor;
  if (typeof valor === "string" && /^[1-9]\d*$/.test(valor)) return Number(valor);
  return null;
}

function google(api, bytes, sha256, revision) {
  return ficha({
    id: "google-" + api,
    api,
    proveedor: "google",
    tipo: "google",
    revision,
    bytes,
    sha256,
    origen: "SDK de Google",
    fuente: "https://dl.google.com/android/repository/" + revision,
    cobertura: COBERTURA_GOOGLE(api),
    licencia: LICENCIA_GOOGLE,
    capacidades: CAPACIDADES_BASE,
  });
}

function apkc(api, bytes, sha256, revision, origen, cobertura) {
  return ficha({
    id: "apkc-" + api,
    api,
    proveedor: "apkc",
    tipo: "aosp",
    revision,
    bytes,
    sha256,
    origen,
    fuente: FUENTE_APKC,
    cobertura,
    licencia: LICENCIA_APKC,
    capacidades: CAPACIDADES_BASE,
  });
}

// El orden conserva el de la lista histórica de JARS_VERIFICADOS: el código existente busca la
// primera ficha por tamaño, API y tipo, y no debe cambiar a qué entrada apunta.
export const DESCRIPTORES_SDK = Object.freeze([
  // Android 8.1: firma pública AOSP histórica, parcial y sin Google. La revisión exacta de
  // estas cuatro fuentes históricas no está declarada en el repo; no se inventa.
  apkc(27, 2539054, "1e35fd411b9c4fee48e1da540b15e778ae496353988e1ad9d9f38b3f9145c01d",
    "no-declarada", "JAR propio de APKC (parcial)",
    COBERTURA_APKC(27, "API 27 parcial: las plantillas compilan, pero aún faltan declaraciones")),
  // Android 9: perfiles opcionales NFC y texto. Cobertura parcial explícita.
  apkc(28, 2628617, "27fdb37bd664ed49be8227fb532045f1f3465fd97649eb703a6bae4eb9d41c31",
    "no-declarada", "JAR propio de APKC (parcial)",
    COBERTURA_APKC(28, "API 28 parcial: las plantillas compilan, pero aún faltan declaraciones")),
  // Dos emisiones reproducibles de las fuentes fijadas Android 10 y 11, sin revisión declarada.
  apkc(29, 2751414, "c8eb5aec0269fb0d7becf6afc8c3c41c40ce6b250275857ed3beea2c8624c943",
    "no-declarada", "JAR propio de APKC", COBERTURA_APKC(29)),
  apkc(30, 2901002, "c8c2ffe34b199956ebc0b3503ad881e11f3c9f4719bf7b5f4d4bccbe8e8dcbf4",
    "no-declarada", "JAR propio de APKC", COBERTURA_APKC(30)),
  // Perfiles AOSP de Android 12 y 12L verificados en apkc-web 6942b856.
  apkc(31, 3192793, "7c920716e6e1531e4eba88d84d0fe7abf94e471662117c2e8387e9d9ed6c2722",
    "apkc-web@6942b856", "JAR propio de APKC",
    COBERTURA_APKC(31, "API 31: perfiles AOSP de Android 12; no distribuir el JAR")),
  apkc(32, 3196852, "1a9c2ab598b88ae168dd453a55d34ca4db026c5bdba032cd5b78ee0d253d5934",
    "apkc-web@6942b856", "JAR propio de APKC",
    COBERTURA_APKC(32, "API 32: perfiles AOSP de Android 12L; no distribuir el JAR")),
  // JAR propio generado de fuentes AOSP, receta comprobada en apkc-web 3e7bddd.
  apkc(33, 3338420, "4ec4068e5018acc9dd56530c34054422f2da68f70bdd9f594028f0946a83c5f0",
    "apkc-web@3e7bddd", "JAR propio de APKC", COBERTURA_APKC(33)),
  // ZIP oficiales de Google: el JAR extraído es el que se importa a OPFS.
  google(27, 29515251, "c94be7c1b823cd9672636f92d3c995e85cecb3674b2cbd4e8614db731367dc7f", "platform-27_r03.zip"),
  google(28, 46784255, "d20853d289a5161d9cf1c1268d7923076487d4fa68c970b0733e2d5a0ccfc3c5", "platform-28_r06.zip"),
  google(29, 21171708, "d4ce0daae1695abc7497009c61237f774f52c6ffdc222784e03f60effb917532", "platform-29_r05.zip"),
  google(30, 21500314, "96ccfdc84d15fad4e22d76cbb8ef38b150a4b56327957067875ca7e18113a424", "platform-30_r03.zip"),
  google(31, 22022041, "d53c940da56e816deb259c3b43b667b43d82d8615029ee10fa5bff641ef0123d", "platform-31_r01.zip"),
  google(32, 26713515, "173d24a7b972769008d3c789073c21b3be6a8ecdbf946bacb9ef261b70fdfa54", "platform-32_r01.zip"),
  google(33, 27139018, "fd628aa21321859a9035c6aae4b084b7d3fdb3f230be5cd5ec76541e32f7c963", "platform-33-ext3_r03.zip"),
  google(35, 27092450, "4566663c3876e022b4fa4ced8c8697c4ab1688267f090114fd92d027b32e619b", "platform-35_r02.zip"),
  google(34, 26361808, "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad", "platform-34-ext7_r03.zip"),
  // AOSP 34: stub parcial; para Lienzo o Chat Bluetooth hace falta el paquete de Google.
  apkc(34, 3003638, "930a1615110a8472d092b2a3bc71b0729c31dc47555fde3c9afa0d9f187ec204",
    "android-14.0.0_r75", "stub AOSP parcial (usa el SDK de Google para Lienzo o Chat Bluetooth)",
    COBERTURA_APKC(34, "API 34: stub AOSP parcial; para Lienzo o Chat Bluetooth usa el SDK de Google")),
]);

// Alias histórico: el código anterior importaba esta lista con forma {api, tipo, origen, bytes,
// sha256}; las fichas conservan esos campos además de los normalizados.
export const JARS_VERIFICADOS = DESCRIPTORES_SDK;

export function validarDescriptor(entrada) {
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) {
    throw new TypeError("Descriptor SDK inválido.");
  }
  const texto = (valor, campo) => {
    if (typeof valor !== "string" || !valor.trim()) throw new TypeError(campo + " debe ser texto no vacío.");
    return valor;
  };
  texto(entrada.id, "descriptor.id");
  if (!Number.isInteger(entrada.api) || entrada.api < 1) throw new TypeError("descriptor.api inválido.");
  if (!RE_PROVEEDOR.test(entrada.proveedor)) throw new TypeError("descriptor.proveedor inválido.");
  texto(entrada.revision, "descriptor.revision");
  if (/[\s\0]/.test(entrada.revision)) {
    throw new TypeError("descriptor.revision no puede contener espacios ni NUL.");
  }
  if (!Number.isInteger(entrada.bytes) || entrada.bytes < 1) throw new TypeError("descriptor.bytes inválido.");
  if (typeof entrada.sha256 !== "string" || !RE_SHA256.test(entrada.sha256)) {
    throw new TypeError("descriptor.sha256 debe ser SHA-256 hexadecimal en minúsculas.");
  }
  texto(entrada.fuente, "descriptor.fuente");
  texto(entrada.licencia, "descriptor.licencia");
  texto(entrada.origen, "descriptor.origen");
  if (entrada.proveedor === "google" && entrada.tipo !== "google") {
    throw new TypeError("Un descriptor de Google no puede marcarse como " + entrada.tipo + ".");
  }
  if (entrada.proveedor === "apkc" && entrada.tipo !== "aosp") {
    throw new TypeError("Un descriptor de APKC no puede marcarse como " + entrada.tipo + ".");
  }
  if (!entrada.cobertura || typeof entrada.cobertura !== "object" || Array.isArray(entrada.cobertura)) {
    throw new TypeError("descriptor.cobertura inválida.");
  }
  texto(entrada.cobertura.tipo, "descriptor.cobertura.tipo");
  if (!ESTADOS_COBERTURA.includes(entrada.cobertura.estado)) {
    throw new TypeError("descriptor.cobertura.estado inválido.");
  }
  texto(entrada.cobertura.nota, "descriptor.cobertura.nota");
  if (!entrada.capacidades || typeof entrada.capacidades !== "object" || Array.isArray(entrada.capacidades)) {
    throw new TypeError("descriptor.capacidades inválidas.");
  }
  for (const [clave, valor] of Object.entries(entrada.capacidades)) {
    if (!ESTADOS_CAPACIDAD.includes(valor)) {
      throw new TypeError("descriptor.capacidades." + clave + " debe ser medida o no-medida.");
    }
  }
  if (entrada.capacidades.identificarPorHuella !== "medida") {
    throw new TypeError("descriptor.capacidades.identificarPorHuella debe ser medida.");
  }
  return entrada;
}

function validarPlataforma(apiTexto, entrada) {
  const api = Number(apiTexto);
  if (!Number.isInteger(api) || api < 1 || String(api) !== String(apiTexto)) {
    throw new TypeError("Plataforma SDK con clave inválida: " + apiTexto);
  }
  if (!entrada || typeof entrada !== "object" || entrada.api !== api) {
    throw new TypeError("Plataforma SDK de API " + api + " inconsistente.");
  }
  if (typeof entrada.codename !== "string" || !entrada.codename.trim()) {
    throw new TypeError("Plataforma SDK de API " + api + " sin codename.");
  }
  if (typeof entrada.ruta !== "string" || !entrada.ruta.startsWith("/sdk/") ||
      !entrada.ruta.endsWith(".jar") || entrada.ruta.includes("..")) {
    throw new TypeError("Ruta legacy inválida para API " + api + ".");
  }
  if (typeof entrada.paquete !== "string" || !/^platform-[\w.-]+\.zip$/.test(entrada.paquete)) {
    throw new TypeError("Paquete oficial inválido para API " + api + ".");
  }
  return entrada;
}

export function crearCatalogoSdk({ descriptores: descriptoresEntrada = DESCRIPTORES_SDK, plataformas = PLATAFORMAS_SDK } = {}) {
  if (!Array.isArray(descriptoresEntrada)) throw new TypeError("descriptores debe ser una lista.");
  if (!plataformas || typeof plataformas !== "object") throw new TypeError("plataformas inválidas.");
  const porId = new Map();
  const porRevision = new Map();
  const porHuella = new Map();
  const lista = [];
  for (const entrada of descriptoresEntrada) {
    validarDescriptor(entrada);
    if (porId.has(entrada.id)) throw new TypeError("Descriptor duplicado: " + entrada.id);
    // Varias revisiones del mismo proveedor y API pueden coexistir si tienen revisión, id y
    // huella distintas; la ruta canónica las separa por SHA-256. La ruta legacy sigue siendo
    // un alias por API que se resuelve por huella en la migración.
    const claveRevision = entrada.api + ":" + entrada.proveedor + ":" + entrada.revision;
    if (porRevision.has(claveRevision)) {
      throw new TypeError("Revisión duplicada para " + entrada.proveedor + " API " + entrada.api + ": " + entrada.revision + ".");
    }
    // Un mismo SHA-256 no puede repetirse aunque cambien bytes o revisión: la ruta canónica se
    // indexa por huella y dos fichas con el mismo hash se pisarían.
    if (porHuella.has(entrada.sha256)) {
      throw new TypeError("Huella duplicada: " + entrada.sha256);
    }
    const copia = Object.isFrozen(entrada) && Object.isFrozen(entrada.cobertura) &&
      Object.isFrozen(entrada.capacidades) ? entrada : ficha(entrada);
    porId.set(copia.id, copia);
    porRevision.set(claveRevision, copia);
    porHuella.set(entrada.sha256, copia);
    lista.push(copia);
  }
  const listaFija = Object.freeze(lista);
  const plataformasLista = [];
  const rutasLegacy = new Map();
  const plataformasPorApi = new Map();
  for (const [clave, entrada] of Object.entries(plataformas)) {
    const valida = validarPlataforma(clave, entrada);
    if (rutasLegacy.has(valida.ruta)) {
      throw new TypeError("Ruta legacy duplicada: " + valida.ruta);
    }
    if (plataformasPorApi.has(String(valida.api))) {
      throw new TypeError("Plataforma duplicada para API " + valida.api + ".");
    }
    const copia = Object.freeze({ ...valida });
    rutasLegacy.set(copia.ruta, copia);
    plataformasPorApi.set(String(copia.api), copia);
    plataformasLista.push(copia);
  }
  plataformasLista.sort((a, b) => a.api - b.api);
  const plataformasFijas = Object.freeze(plataformasLista);
  const porApi = new Map();
  for (const entrada of lista) {
    if (!porApi.has(entrada.api)) porApi.set(entrada.api, []);
    porApi.get(entrada.api).push(entrada);
  }
  for (const [api, entradas] of porApi) porApi.set(api, Object.freeze(entradas));

  function listaDescriptores() {
    return listaFija;
  }
  function plataformasDeCatalogo() {
    return plataformasFijas;
  }
  function porIdDeCatalogo(id) {
    return porId.get(id) || null;
  }
  function porApiDeCatalogo(api, proveedor) {
    const numero = normalizarApi(api);
    const entradas = numero === null ? Object.freeze([]) : (porApi.get(numero) || Object.freeze([]));
    if (proveedor === undefined) return entradas;
    const delProveedor = entradas.filter((d) => d.proveedor === proveedor);
    // Con una sola revisión del proveedor devuelve la ficha; si hay varias, el llamador debe
    // elegir con `seleccionar({ api, proveedor, revision })` en vez de recibir una arbitraria.
    return delProveedor.length === 1 ? delProveedor[0] : null;
  }
  function plataforma(api) {
    const numero = normalizarApi(api);
    return numero === null ? null : (plataformasPorApi.get(String(numero)) || null);
  }
  function candidatosPorTamano(bytes) {
    if (!Number.isInteger(bytes) || bytes < 0) throw new TypeError("bytes debe ser un entero no negativo.");
    return Object.freeze(listaFija.filter((d) => d.bytes === bytes));
  }
  function identificarPorHuella({ bytes, sha256 } = {}) {
    if (!Number.isInteger(bytes) || bytes < 0) throw new TypeError("bytes debe ser un entero no negativo.");
    if (typeof sha256 !== "string" || !RE_SHA256.test(sha256)) {
      throw new TypeError("sha256 debe ser SHA-256 hexadecimal en minúsculas.");
    }
    const descriptor = porHuella.get(sha256) || null;
    return descriptor && descriptor.bytes === bytes ? descriptor : null;
  }
  function rutaLegacy(descriptor) {
    const fichaValida = porId.get(descriptor?.id);
    if (!fichaValida) throw new TypeError("Descriptor desconocido.");
    const p = plataforma(fichaValida.api);
    if (!p) throw new TypeError("No hay ruta legacy para API " + fichaValida.api + ".");
    return p.ruta;
  }
  function resolverRutaLegacy(ruta) {
    const p = rutasLegacy.get(ruta);
    return p ? Object.freeze({ api: p.api, ruta: p.ruta }) : null;
  }
  function rutaCanonicaDe(ficha) {
    // Ruta nueva por proveedor y huella: dos JAR de la misma API (Google y stub APKC) nunca
    // comparten archivo, y dos revisiones del mismo proveedor tampoco.
    return "/sdk/catalogo/" + ficha.proveedor + "/api-" + ficha.api + "/" + ficha.sha256 + ".jar";
  }
  const porRutaCanonicaMap = new Map();
  for (const ficha of listaFija) porRutaCanonicaMap.set(rutaCanonicaDe(ficha), ficha);
  function rutaCanonica(descriptor) {
    const fichaValida = porId.get(descriptor?.id);
    if (!fichaValida) throw new TypeError("Descriptor desconocido.");
    return rutaCanonicaDe(fichaValida);
  }
  function porRutaCanonica(ruta) {
    return typeof ruta === "string" ? (porRutaCanonicaMap.get(ruta) || null) : null;
  }
  function migrarLegacy({ ruta, bytes, sha256 } = {}) {
    const rutaValida = resolverRutaLegacy(ruta);
    if (!rutaValida) return Object.freeze({ ok: false, motivo: "ruta legacy desconocida" });
    let descriptor = null;
    try {
      descriptor = identificarPorHuella({ bytes, sha256 });
    } catch {
      return Object.freeze({ ok: false, motivo: "huella o tamaño inválidos" });
    }
    if (!descriptor) return Object.freeze({ ok: false, motivo: "huella no reconocida" });
    if (descriptor.api !== rutaValida.api) {
      return Object.freeze({ ok: false, motivo: "la huella no corresponde a la API de la ruta" });
    }
    return Object.freeze({
      ok: true,
      ruta: rutaValida.ruta,
      descriptor,
      rutaCanonica: rutaCanonica(descriptor),
    });
  }
  function seleccionar({ api, proveedor, revision } = {}) {
    const numero = normalizarApi(api);
    const entradas = numero === null ? Object.freeze([]) : (porApi.get(numero) || Object.freeze([]));
    const coinciden = entradas.filter((d) =>
      (proveedor === undefined || d.proveedor === proveedor) &&
      (revision === undefined || d.revision === revision));
    return coinciden.length === 1 ? coinciden[0] : null;
  }
  return Object.freeze({
    descriptores: listaDescriptores, plataformas: plataformasDeCatalogo, porId: porIdDeCatalogo,
    porApi: porApiDeCatalogo, plataforma, candidatosPorTamano, identificarPorHuella,
    rutaLegacy, resolverRutaLegacy, rutaCanonica, porRutaCanonica, migrarLegacy, seleccionar,
  });
}

export const CATALOGO_SDK = crearCatalogoSdk();

function exigirCatalogo(catalogo) {
  for (const metodo of ["porId", "rutaCanonica", "porRutaCanonica", "resolverRutaLegacy", "migrarLegacy"]) {
    if (!catalogo || typeof catalogo[metodo] !== "function") {
      throw new TypeError("catálogo SDK inválido: falta " + metodo + ".");
    }
  }
  return catalogo;
}

function textoNoVacioSdk(valor, campo) {
  if (typeof valor !== "string" || !valor.trim()) {
    throw new TypeError(campo + " debe ser texto no vacío.");
  }
  return valor;
}

function enteroPositivoSdk(valor, campo) {
  if (!Number.isInteger(valor) || valor < 1) {
    throw new TypeError(campo + " debe ser un entero positivo.");
  }
  return valor;
}

function rutaSdkValida(ruta) {
  if (typeof ruta !== "string" || !ruta.startsWith("/sdk/")) return false;
  if (ruta.includes("\\") || ruta.includes("\0")) return false;
  return !ruta.split("/").some((parte) => parte === "." || parte === "..");
}

function entradaInventario(indice, entrada) {
  const base = {
    indice,
    ruta: typeof entrada?.ruta === "string" ? entrada.ruta : null,
    bytes: Number.isInteger(entrada?.bytes) ? entrada.bytes : null,
    sha256: typeof entrada?.sha256 === "string" ? entrada.sha256 : null,
  };
  return (estado, extra = {}) => Object.freeze({
    ...base,
    estado,
    descriptor: extra.descriptor || null,
    rutaCanonica: extra.rutaCanonica || null,
    motivo: extra.motivo || "",
  });
}

export function inventariarSdk({ archivos = [], catalogo = CATALOGO_SDK } = {}) {
  if (!Array.isArray(archivos)) throw new TypeError("archivos debe ser una lista.");
  exigirCatalogo(catalogo);
  const entradas = [];
  const conflictos = [];
  const vistosPorRuta = new Map();
  for (let indice = 0; indice < archivos.length; indice++) {
    const bruto = archivos[indice];
    const armar = entradaInventario(indice, bruto);
    let entrada;
    if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) {
      entrada = armar("invalida", { motivo: "entrada inválida" });
    } else if (typeof bruto.ruta !== "string" || !rutaSdkValida(bruto.ruta)) {
      entrada = armar("invalida", { motivo: "ruta fuera del catálogo SDK" });
    } else if (!Number.isInteger(bruto.bytes) || bruto.bytes < 1 ||
        typeof bruto.sha256 !== "string" || !RE_SHA256.test(bruto.sha256)) {
      entrada = armar("invalida", { motivo: "tamaño o huella inválidos" });
    } else {
      const canonica = catalogo.porRutaCanonica(bruto.ruta);
      if (canonica) {
        entrada = canonica.bytes === bruto.bytes && canonica.sha256 === bruto.sha256
          ? armar("canonica", { descriptor: canonica, rutaCanonica: bruto.ruta })
          : armar("invalida", { motivo: "la ruta canónica no coincide con su huella" });
      } else if (catalogo.resolverRutaLegacy(bruto.ruta)) {
        const migrada = catalogo.migrarLegacy({
          ruta: bruto.ruta, bytes: bruto.bytes, sha256: bruto.sha256,
        });
        entrada = migrada.ok
          ? armar("legacy", {
            descriptor: migrada.descriptor,
            rutaCanonica: migrada.rutaCanonica,
          })
          : armar("invalida", { motivo: migrada.motivo });
      } else {
        entrada = armar("ajena", { motivo: "ruta fuera del catálogo SDK" });
      }
    }
    entradas.push(entrada);
    if (entrada.ruta !== null) {
      const previa = vistosPorRuta.get(entrada.ruta);
      if (!previa) {
        vistosPorRuta.set(entrada.ruta, entrada);
      } else if (previa.bytes !== entrada.bytes || previa.sha256 !== entrada.sha256) {
        conflictos.push(Object.freeze({
          ruta: entrada.ruta,
          motivo: "ruta duplicada con contenidos distintos",
        }));
      }
    }
  }
  const porEstado = (estado) => Object.freeze(entradas.filter((e) => e.estado === estado));
  const canonicas = porEstado("canonica");
  const legacy = porEstado("legacy");
  return Object.freeze({
    entradas: Object.freeze(entradas),
    validas: Object.freeze([...canonicas, ...legacy]),
    canonicas,
    legacy,
    invalidas: porEstado("invalida"),
    ajenas: porEstado("ajena"),
    conflictos: Object.freeze(conflictos),
  });
}

export function planificarPreparacionSdk({
  archivos = [], descriptor, catalogo = CATALOGO_SDK,
} = {}) {
  const inventario = inventariarSdk({ archivos, catalogo });
  const ficha = catalogo.porId(descriptor?.id);
  if (!ficha) throw new TypeError("Descriptor desconocido.");
  const rutaCanonica = catalogo.rutaCanonica(ficha);
  let rutaLegacy = null;
  try { rutaLegacy = catalogo.rutaLegacy(ficha); } catch { rutaLegacy = null; }
  const conflictos = inventario.conflictos.filter((c) =>
    c.ruta === rutaCanonica || (rutaLegacy !== null && c.ruta === rutaLegacy));
  if (conflictos.length) {
    return Object.freeze({
      ok: false,
      accion: "conflicto",
      descriptor: ficha,
      rutaCanonica,
      rutaOrigen: null,
      reemplazar: false,
      motivo: "inventario con conflicto en la ruta",
      conflictos: Object.freeze(conflictos),
    });
  }
  const invalidaEnCanonica = inventario.invalidas.some((e) => e.ruta === rutaCanonica);
  const canonica = inventario.canonicas.find((e) => e.descriptor.id === ficha.id);
  if (canonica) {
    return Object.freeze({
      ok: true,
      accion: "reutilizar",
      descriptor: ficha,
      rutaCanonica,
      rutaOrigen: null,
      reemplazar: false,
      motivo: "",
      conflictos: Object.freeze([]),
    });
  }
  const legacy = inventario.legacy.find((e) => e.descriptor.id === ficha.id);
  if (legacy) {
    return Object.freeze({
      ok: true,
      accion: "migrar",
      descriptor: ficha,
      rutaCanonica,
      rutaOrigen: legacy.ruta,
      // Si la ruta canónica destino ya tiene un archivo inválido, la migración debe avisar de
      // que lo reemplaza; sin esto la copia podría fallar o dejar el archivo equivocado.
      reemplazar: invalidaEnCanonica,
      motivo: "",
      conflictos: Object.freeze([]),
    });
  }
  return Object.freeze({
    ok: true,
    accion: "escribir",
    descriptor: ficha,
    rutaCanonica,
    rutaOrigen: null,
    reemplazar: invalidaEnCanonica,
    motivo: "",
    conflictos: Object.freeze([]),
  });
}

export function crearSeleccionSdk({
  proyectoId, descriptorId, compileSdk, minSdk, targetSdk, runtimeSdk = null,
  catalogo = CATALOGO_SDK,
} = {}) {
  exigirCatalogo(catalogo);
  const proyecto = textoNoVacioSdk(proyectoId, "proyectoId");
  const id = textoNoVacioSdk(descriptorId, "descriptorId");
  const descriptor = catalogo.porId(id);
  if (!descriptor || descriptor.id !== id) throw new TypeError("Descriptor SDK desconocido.");
  const compile = enteroPositivoSdk(compileSdk, "compileSdk");
  if (compile !== descriptor.api) {
    throw new TypeError("compileSdk debe coincidir con la API del descriptor (" + descriptor.api + ").");
  }
  const min = enteroPositivoSdk(minSdk, "minSdk");
  const target = enteroPositivoSdk(targetSdk, "targetSdk");
  if (target < min) throw new TypeError("targetSdk no puede ser menor que minSdk.");
  const runtime = runtimeSdk === undefined ? null : runtimeSdk;
  if (runtime !== null) enteroPositivoSdk(runtime, "runtimeSdk");
  return Object.freeze({
    proyectoId: proyecto,
    descriptorId: descriptor.id,
    proveedor: descriptor.proveedor,
    revision: descriptor.revision,
    compileSdk: descriptor.api,
    minSdk: min,
    targetSdk: target,
    runtimeSdk: runtime,
    bytes: descriptor.bytes,
    sha256: descriptor.sha256,
  });
}

export function capturarSdkParaBuild(seleccion, { catalogo = CATALOGO_SDK } = {}) {
  exigirCatalogo(catalogo);
  if (!seleccion || typeof seleccion !== "object" || Array.isArray(seleccion)) {
    throw new TypeError("Selección SDK inválida.");
  }
  const capturada = crearSeleccionSdk({
    proyectoId: seleccion.proyectoId,
    descriptorId: seleccion.descriptorId,
    compileSdk: seleccion.compileSdk,
    minSdk: seleccion.minSdk,
    targetSdk: seleccion.targetSdk,
    runtimeSdk: seleccion.runtimeSdk,
    catalogo,
  });
  if (capturada.sha256 !== seleccion.sha256 || capturada.bytes !== seleccion.bytes ||
      capturada.proveedor !== seleccion.proveedor || capturada.revision !== seleccion.revision) {
    throw new TypeError("La selección SDK no coincide con el descriptor del catálogo.");
  }
  const descriptor = catalogo.porId(capturada.descriptorId);
  return Object.freeze({ ...capturada, rutaCanonica: catalogo.rutaCanonica(descriptor) });
}

export function crearRegistroSeleccionesSdk({ catalogo = CATALOGO_SDK } = {}) {
  exigirCatalogo(catalogo);
  const selecciones = new Map();
  function guardar(seleccion) {
    const capturada = capturarSdkParaBuild(seleccion, { catalogo });
    selecciones.set(capturada.proyectoId, capturada);
    return capturada;
  }
  function obtener(proyectoId) {
    const proyecto = textoNoVacioSdk(proyectoId, "proyectoId");
    return selecciones.get(proyecto) || null;
  }
  function listar() {
    return Object.freeze([...selecciones.values()]);
  }
  function borrar(proyectoId) {
    const proyecto = textoNoVacioSdk(proyectoId, "proyectoId");
    return selecciones.delete(proyecto);
  }
  function capturarParaBuild(proyectoId) {
    const seleccion = obtener(proyectoId);
    if (!seleccion) throw new Error("No hay selección SDK para el proyecto " + proyectoId + ".");
    return capturarSdkParaBuild(seleccion, { catalogo });
  }
  return Object.freeze({ guardar, obtener, listar, borrar, capturarParaBuild });
}
