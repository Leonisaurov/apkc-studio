// Contrato puro del SDK Manager: combina el catálogo de JAR y el inventario de archivos para
// exponer estados por API/proveedor, acciones honestas (consentimiento Google o importación de
// un JAR propio sin inventar descargas) y el preflight de compilación sin tocar DOM, OPFS, red,
// el proyecto ni `targetSdk`. La UI consume estos datos; no escribe nada por sí solo.
import {
  CATALOGO_SDK, PROVEEDORES_SDK, inventariarSdk, planificarPreparacionSdk,
  capturarSdkParaBuild, crearSeleccionSdk,
} from "./catalogo-sdk.mjs";
import {validarIdentidadProyecto} from "./almacen-proyectos.mjs";

export const ESTADOS_INSTALACION = Object.freeze([
  "canonica", "legacy", "invalida", "conflicto", "ausente",
]);

const TERMINOS_GOOGLE = "https://developer.android.com/studio/terms";

function exigirCatalogo(catalogo) {
  for (const metodo of ["porId", "porApi", "plataforma", "plataformas", "descriptores",
    "rutaCanonica", "rutaLegacy", "resolverRutaLegacy", "migrarLegacy"]) {
    if (!catalogo || typeof catalogo[metodo] !== "function") {
      throw new TypeError("catálogo SDK inválido: falta " + metodo + ".");
    }
  }
  return catalogo;
}

function normalizarApi(valor, campo = "api") {
  if (typeof valor === "number" && Number.isInteger(valor) && valor >= 1) return valor;
  if (typeof valor === "string" && /^[1-9]\d*$/.test(valor)) return Number(valor);
  throw new TypeError(campo + " debe ser un entero positivo.");
}


function esObjetoPlano(valor) {
  return !!valor && typeof valor === "object" && !Array.isArray(valor);
}

// Copia los campos que `inventariarSdk` lee en el momento de crear el gestor: mutar después el
// arreglo o sus objetos no puede hacer que el inventario y las acciones de una misma instancia
// se contradigan.
function instantaneaArchivos(archivos) {
  return Object.freeze(archivos.map((entrada) => {
    if (!entrada || typeof entrada !== "object") return entrada;
    if (Array.isArray(entrada)) return Object.freeze([]);
    return Object.freeze({
      ruta: entrada.ruta,
      bytes: entrada.bytes,
      sha256: entrada.sha256,
    });
  }));
}

function congelarOpcion(descriptor, estado, preparacion) {
  return Object.freeze({
    id: descriptor.id,
    api: descriptor.api,
    proveedor: descriptor.proveedor,
    revision: descriptor.revision,
    bytes: descriptor.bytes,
    sha256: descriptor.sha256,
    origen: descriptor.origen,
    fuente: descriptor.fuente,
    licencia: descriptor.licencia,
    cobertura: descriptor.cobertura,
    capacidades: descriptor.capacidades,
    estado: estado.estado,
    rutaInstalada: estado.rutaInstalada,
    rutaCanonica: estado.rutaCanonica,
    requierePreparacion: preparacion?.accion === "migrar",
    reemplazaCanonicaInvalida: preparacion?.accion === "migrar" && preparacion.reemplazar === true,
  });
}

function planificarParaDescripcion({ catalogo, archivos, descriptor }) {
  try {
    return planificarPreparacionSdk({ archivos, descriptor, catalogo });
  } catch {
    return Object.freeze({
      ok: false, accion: "conflicto", descriptor, rutaCanonica: null,
      rutaOrigen: null, reemplazar: false, motivo: "no se pudo planificar la preparación",
      conflictos: Object.freeze([]),
    });
  }
}

export function crearGestorSdk({ catalogo = CATALOGO_SDK, archivos = [] } = {}) {
  exigirCatalogo(catalogo);
  if (!Array.isArray(archivos)) throw new TypeError("archivos debe ser una lista.");
  const archivosFijos = instantaneaArchivos(archivos);
  const inventor = inventariarSdk({ archivos: archivosFijos, catalogo });

  function estadoDescriptor(descriptorOrId) {
    const id = typeof descriptorOrId === "string" ? descriptorOrId : descriptorOrId?.id;
    const descriptor = catalogo.porId(id);
    if (!descriptor) throw new TypeError("Descriptor SDK desconocido.");
    const rutaCanonica = catalogo.rutaCanonica(descriptor);
    let rutaLegacy = null;
    try { rutaLegacy = catalogo.rutaLegacy(descriptor); } catch { rutaLegacy = null; }
    const conflictos = inventor.conflictos.filter((c) =>
      c.ruta === rutaCanonica || (rutaLegacy !== null && c.ruta === rutaLegacy));
    const invalidas = inventor.invalidas.filter((e) =>
      e.ruta === rutaCanonica || (rutaLegacy !== null && e.ruta === rutaLegacy));
    const canonica = inventor.canonicas.find((e) => e.descriptor.id === descriptor.id) || null;
    const legacy = inventor.legacy.find((e) => e.descriptor.id === descriptor.id) || null;
    const preparacion = planificarParaDescripcion({ catalogo, archivos: archivosFijos, descriptor });
    let estado = "ausente";
    let rutaInstalada = null;
    if (conflictos.length) {
      estado = "conflicto";
    } else if (canonica) {
      estado = "canonica";
      rutaInstalada = canonica.ruta;
    } else if (legacy) {
      estado = "legacy";
      rutaInstalada = legacy.ruta;
    } else if (invalidas.length) {
      estado = "invalida";
    }
    return Object.freeze({
      estado,
      descriptor,
      rutaInstalada,
      rutaCanonica,
      preparacion,
      conflictos: Object.freeze([...conflictos]),
      invalidas: Object.freeze([...invalidas]),
    });
  }

  function listarApi() {
    const apis = new Set(catalogo.plataformas().map((p) => p.api));
    for (const d of catalogo.descriptores()) apis.add(d.api);
    const filas = [...apis].sort((a, b) => a - b).map((api) => {
      const plataforma = catalogo.plataforma(api) || null;
      const opciones = catalogo.porApi(api).map((descriptor) => {
        const estado = estadoDescriptor(descriptor);
        return congelarOpcion(descriptor, estado, estado.preparacion);
      });
      return Object.freeze({
        api,
        codename: plataforma?.codename || "",
        paqueteOficial: plataforma?.paquete || null,
        rutaLegacy: plataforma?.ruta || null,
        guia: plataforma?.guia || null,
        opciones: Object.freeze(opciones),
      });
    });
    return Object.freeze(filas);
  }

  function resolverProveedor(opciones) {
    const { api: apiBruta, proveedor, revision } = opciones;
    if (!PROVEEDORES_SDK.includes(proveedor)) {
      throw new TypeError("proveedor debe ser google o apkc.");
    }
    const api = normalizarApi(apiBruta);
    let entradas = catalogo.porApi(api).filter((d) => d.proveedor === proveedor);
    if (revision !== undefined) {
      if (typeof revision !== "string" || !revision.trim()) {
        throw new TypeError("revision debe ser texto no vacío.");
      }
      entradas = entradas.filter((d) => d.revision === revision);
    }
    if (!entradas.length) {
      throw new Error("No hay JAR de " + proveedor + " para API " + api +
        (revision !== undefined ? " con revisión " + revision : "") + ".");
    }
    if (entradas.length > 1) {
      throw new TypeError("Hay varias revisiones para " + proveedor + " API " + api +
        "; elige revision entre: " + entradas.map((d) => d.revision).join(", ") + ".");
    }
    return entradas[0];
  }

  function planificarAccion(opciones = {}) {
    if (!esObjetoPlano(opciones)) throw new TypeError("opciones debe ser un objeto.");
    const permitidas = new Set(["api", "proveedor", "revision", "consentimientoGoogle"]);
    for (const clave of Object.keys(opciones)) {
      if (!permitidas.has(clave)) throw new TypeError("Opción desconocida: " + clave + ".");
    }
    const descriptor = resolverProveedor(opciones);
    const consentimientoGoogle = opciones.consentimientoGoogle === true;
    const estado = estadoDescriptor(descriptor);
    const base = {
      descriptor,
      api: descriptor.api,
      proveedor: descriptor.proveedor,
      revision: descriptor.revision,
      estadoInstalacion: estado.estado,
      rutaCanonica: estado.rutaCanonica,
      rutaInstalada: estado.rutaInstalada,
      conflicto: estado.estado === "conflicto",
      archivoInvalido: estado.estado === "invalida",
      invalidas: estado.invalidas,
      conflictos: estado.conflictos,
      mutaProyecto: false,
      cambiaTargetSdk: false,
      descargaAutomatica: false,
      cobertura: descriptor.cobertura,
      licencia: descriptor.licencia,
      fuente: descriptor.fuente,
      sha256: descriptor.sha256,
      bytes: descriptor.bytes,
    };
    if (estado.estado === "conflicto") {
      return Object.freeze({
        ...base,
        ok: false,
        accion: "conflicto",
        requiereConsentimiento: false,
        importarCon: null,
        motivo: "El inventario tiene un conflicto en la ruta del JAR: " +
          estado.conflictos.map((c) => c.ruta + " (" + c.motivo + ")").join(", ") + ".",
      });
    }
    if (estado.estado === "canonica" || estado.estado === "legacy") {
      const migrar = estado.estado === "legacy" || estado.preparacion?.accion === "migrar";
      return Object.freeze({
        ...base,
        ok: true,
        accion: migrar ? "migrar" : "reutilizar",
        requiereConsentimiento: false,
        importarCon: null,
        instalado: true,
        permiteCompilar: true,
        requierePreparacion: migrar,
        rutaOrigen: estado.preparacion?.rutaOrigen || (migrar ? estado.rutaInstalada : null),
        reemplazar: estado.preparacion?.reemplazar === true,
        motivo: migrar
          ? "El JAR verificado está en la ruta legacy; se puede preparar su copia canónica conservando el alias."
          : "El JAR verificado ya está en su ruta canónica.",
      });
    }
    const reemplazarInvalido = estado.preparacion?.reemplazar === true;
    const sufijoInvalido = estado.estado === "invalida"
      ? (reemplazarInvalido
        ? " Hay un archivo inválido en la ruta canónica que no se usará; se reemplazará solo tras verificar una copia válida."
        : " Hay un archivo inválido en la ruta legacy que no se usará; la copia válida se escribirá en la ruta canónica sin borrarlo.")
      : "";
    if (descriptor.proveedor === "google") {
      if (!consentimientoGoogle) {
        return Object.freeze({
          ...base,
          ok: false,
          accion: "pedir-consentimiento-google",
          requiereConsentimiento: true,
          consentimientoGoogle: false,
          importarCon: null,
          reemplazarInvalido,
          enlaceTerminos: TERMINOS_GOOGLE,
          motivo: "Para usar el SDK oficial de Google debes aceptar sus términos en su sitio; " +
            "este acuse no sustituye esa aceptación." + sufijoInvalido,
        });
      }
      return Object.freeze({
        ...base,
        ok: true,
        accion: "descargar-oficial-e-importar",
        requiereConsentimiento: false,
        consentimientoGoogle: true,
        importarCon: "android-jar",
        metodo: "enlace-externo-e-importacion",
        url: descriptor.fuente,
        reemplazarInvalido,
        motivo: "Aceptados los términos en el sitio de Google: descarga el paquete oficial y " +
          "selecciona el .jar o .zip en Studio para verificar su huella." + sufijoInvalido,
      });
    }
    return Object.freeze({
      ...base,
      ok: true,
      accion: "importar-jar-propio",
      requiereConsentimiento: false,
      importarCon: "android-jar",
      guia: catalogo.plataforma(descriptor.api)?.guia || null,
      reemplazarInvalido,
      motivo: "No hay descarga automática de este JAR propio; usa la guía real o importa un " +
        "archivo que coincida con el tamaño y SHA-256 esperados. Cobertura: " +
        descriptor.cobertura.estado + " — " + descriptor.cobertura.nota + "." + sufijoInvalido,
    });
  }

  function evaluarPreflight(opciones = {}) {
    if (!esObjetoPlano(opciones)) throw new TypeError("opciones debe ser un objeto.");
    const permitidas = new Set(["api", "minSdk", "targetSdk", "seleccion", "consentimientoGoogle"]);
    for (const clave of Object.keys(opciones)) {
      if (!permitidas.has(clave)) throw new TypeError("Opción desconocida: " + clave + ".");
    }
    const api = normalizarApi(opciones.api, "api (compileSdk)");
    const minSdk = normalizarApi(opciones.minSdk, "minSdk");
    const targetSdk = normalizarApi(opciones.targetSdk, "targetSdk");
    const base = { api, minSdk, targetSdk, mutaProyecto: false, cambiaTargetSdk: false };
    if (targetSdk < minSdk) {
      return Object.freeze({
        ...base, ok: false, listo: false,
        accion: Object.freeze({ tipo: "corregir-ajustes", mutaProyecto: false, cambiaTargetSdk: false }),
        motivo: "targetSdk no puede ser menor que minSdk.",
      });
    }
    if (api < targetSdk) {
      return Object.freeze({
        ...base, ok: false, listo: false,
        accion: Object.freeze({ tipo: "corregir-ajustes", mutaProyecto: false, cambiaTargetSdk: false }),
        motivo: "compileSdk no puede ser menor que targetSdk.",
      });
    }
    const consentimientoGoogle = opciones.consentimientoGoogle === true;
    if (opciones.seleccion !== undefined) {
      let capturada;
      try { capturada = capturarSdkParaBuild(opciones.seleccion, { catalogo }); }
      catch (e) {
        return Object.freeze({
          ...base, ok: false, listo: false,
          accion: Object.freeze({ tipo: "reseleccionar-sdk", mutaProyecto: false, cambiaTargetSdk: false }),
          motivo: "La selección SDK no es válida para el catálogo: " + String((e && e.message) || e),
        });
      }
      if (capturada.compileSdk !== api) {
        return Object.freeze({
          ...base, ok: false, listo: false,
          accion: Object.freeze({ tipo: "reseleccionar-sdk", mutaProyecto: false, cambiaTargetSdk: false }),
          motivo: "La selección SDK es de API " + capturada.compileSdk +
            " y no corresponde a compileSdk " + api + "; no se cambia automáticamente.",
        });
      }
      if (capturada.minSdk !== minSdk || capturada.targetSdk !== targetSdk) {
        return Object.freeze({
          ...base, ok: false, listo: false, seleccion: capturada,
          accion: Object.freeze({ tipo: "reseleccionar-sdk", mutaProyecto: false, cambiaTargetSdk: false }),
          motivo: "La selección SDK se capturó con minSdk " + capturada.minSdk + " y targetSdk " +
            capturada.targetSdk + ", y el proyecto pide minSdk " + minSdk + " y targetSdk " +
            targetSdk + "; no se cambian automáticamente.",
        });
      }
      const descriptor = catalogo.porId(capturada.descriptorId);
      const estado = estadoDescriptor(descriptor);
      if (estado.estado === "canonica" || estado.estado === "legacy") {
        return Object.freeze({
          ...base, ok: true, listo: true,
          seleccion: capturada,
          descriptor,
          rutaInstalada: estado.rutaInstalada,
          estadoInstalacion: estado.estado,
          accion: Object.freeze({
            tipo: "compilar",
            permiteCompilar: true,
            requierePreparacion: estado.estado === "legacy",
            mutaProyecto: false,
            cambiaTargetSdk: false,
          }),
          motivo: "Hay un JAR verificado compatible con la selección del proyecto.",
        });
      }
      const plan = planificarAccion({
        api: descriptor.api, proveedor: descriptor.proveedor,
        revision: descriptor.revision, consentimientoGoogle,
      });
      return Object.freeze({
        ...base, ok: false, listo: false, seleccion: capturada,
        accion: Object.freeze({ ...plan, tipo: plan.accion }),
      });
    }
    const filas = listarApi().find((f) => f.api === api);
    const opcionesApi = filas ? filas.opciones : Object.freeze([]);
    if (!opcionesApi.length) {
      return Object.freeze({
        ...base, ok: false, listo: false,
        accion: Object.freeze({ tipo: "sin-sdk-para-api", mutaProyecto: false, cambiaTargetSdk: false }),
        motivo: "No hay ningún JAR catalogado para API " + api + ".",
      });
    }
    return Object.freeze({
      ...base, ok: false, listo: false,
      accion: Object.freeze({
        tipo: "elegir-sdk",
        mutaProyecto: false,
        cambiaTargetSdk: false,
        opciones: Object.freeze(opcionesApi.map((opcion) => Object.freeze({
          descriptorId: opcion.id,
          proveedor: opcion.proveedor,
          revision: opcion.revision,
          estado: opcion.estado,
          cobertura: opcion.cobertura,
        }))),
      }),
      motivo: "El proyecto no tiene una selección SDK comprobada para API " + api +
        "; elige proveedor y revisión sin que cambie targetSdk.",
    });
  }

  return Object.freeze({
    inventario: inventor,
    estadoDescriptor,
    listarApi,
    planificarAccion,
    evaluarPreflight,
  });
}

// Lector común de los JAR que el Gestor SDK ya instaló. El UUID y API se
// obtienen de la identidad autorizada del proveedor, no de una ruta de URL.
// No importa, migra, descarga ni prepara alias legacy: sólo ruta canónica.
export function crearLectorSdkProyecto({identidad,catalogo=CATALOGO_SDK,
  storage=globalThis.navigator?.storage,abrirJar,confirmar=async()=>true}={}){
  identidad=validarIdentidadProyecto(identidad);
  if(identidad.root!=="/proyectos/"+identidad.id||typeof confirmar!=="function")
    throw Error("Identidad SDK de proyecto inválida.");
  exigirCatalogo(catalogo);
  if(abrirJar===undefined){
    if(!storage?.getDirectory)throw Error("No se puede consultar el Gestor SDK.");
    abrirJar=async ruta=>{
      let d=await storage.getDirectory();
      const p=ruta.slice(1).split("/");
      for(const n of p.slice(0,-1))d=await d.getDirectoryHandle(n);
      return (await d.getFileHandle(p.at(-1))).getFile();
    };
  }
  if(typeof abrirJar!=="function")throw Error("Lector SDK no disponible.");
  const api=identidad.build.compileSdk;
  async function vigente(id){
    if(id!==identidad.id||await confirmar(identidad)!==true)throw Error("UUID o identidad SDK obsoleta.");
  }
  async function inspeccionar(ficha,conservarBytes=false){
    const ruta=catalogo.rutaCanonica(ficha);
    let f;
    try{f=await abrirJar(ruta);}
    catch(e){if(e?.name==="NotFoundError")return null;throw e;}
    if(!f||!Number.isSafeInteger(f.size)||f.size<0)throw Error("No se pudo consultar el JAR canónico.");
    // Evitar cargar un archivo de tamaño inesperado. No se ofrece por size.
    if(f.size!==ficha.bytes)return {ruta,bytes:f.size,sha256:""};
    const datos=await f.arrayBuffer();
    if(!(datos instanceof ArrayBuffer)||datos.byteLength!==ficha.bytes)return {ruta,bytes:f.size,sha256:""};
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",datos)),x=>x.toString(16).padStart(2,"0")).join("");
    return {ruta,bytes:datos.byteLength,sha256,...(conservarBytes&&sha256===ficha.sha256?{datos}:{})};
  }
  return Object.freeze({
    async listar(id){
      await vigente(id);
      const fichas=catalogo.porApi(api),archivos=[];
      for(const ficha of fichas){const x=await inspeccionar(ficha);if(x)archivos.push(x);}
      const gestor=crearGestorSdk({catalogo,archivos});
      const instalados=fichas.filter(f=>gestor.estadoDescriptor(f).estado==="canonica");
      await vigente(id);return instalados;
    },
    async leer(id,descriptorId){
      await vigente(id);
      const ficha=catalogo.porId(descriptorId);
      if(!ficha||ficha.api!==api)throw Error("Selecciona un SDK del catálogo para la API de este proyecto.");
      const r=await inspeccionar(ficha,true);
      if(!r?.datos)throw Error("El JAR no coincide con el SDK seleccionado.");
      const gestor=crearGestorSdk({catalogo,archivos:[r]});
      if(gestor.estadoDescriptor(ficha).estado!=="canonica")throw Error("El JAR no coincide con el SDK seleccionado.");
      await vigente(id);
      return Object.freeze({ficha,ruta:r.ruta,datos:r.datos});
    },
    seleccion(id,descriptorId,{minSdk,targetSdk}={}){
      if(id!==identidad.id)throw Error("UUID SDK ajeno al proyecto.");
      return crearSeleccionSdk({catalogo,proyectoId:identidad.root,descriptorId,compileSdk:api,minSdk,targetSdk});
    }
  });
}
