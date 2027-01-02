import { crearControlMetodoExacto } from "./metodo-exacto-studio.js";
// La vista previa del teléfono: el mismo layout y el mismo modelo en dos sitios, la vista dividida
// del editor y la vista Pantalla. Los dos modos se llaman como lo que hacen:
//
//   - «Vista previa»: el `res/layout/*.xml` tal como está en el editor, convertido a modelo con
//     `vista-xml.js` y pintado en el canvas. Es un dibujo del layout —jerarquía, textos, tamaños,
//     gravedad y márgenes—, nunca el código XML: no hay `<pre>` ni resaltado de etiquetas. Se
//     refresca al teclear con un debounce corto, no lanza ningún comando de apkc y, si el XML está
//     a medias, conserva el último render bueno y lo dice en la línea de estado.
//   - «Emulador»: el canvas del modelo real de `apkc preview` (tras compilar, con `textoDinamico`),
//     los botones de las vistas que responden a un clic, el registro del emulador (escrituras de
//     view, avisos, pasos y error) y la consola de la app (`System.out.println` y `Log.*`). Arranca
//     en el estado de `onCreate`: el texto cambia solo al pulsar de verdad, y cada clic se manda a
//     `apkc preview --pulsar` en orden. La Terminal abre una sesión Go/WASM persistente y conecta
//     teclado y salida con las PTY que crea la app. La consola de compilación es otra (#consola-pestana).
//
// Reglas que no se relajan:
//   - **Nada muta el modelo.** Los tiradores cambian variables CSS del marco; los canvas solo leen.
//     Un clic solo vuelve a pedir `apkc preview` sobre el apk ya compilado con la lista de clics.
//   - **Todo el texto del intérprete es dato, no marcado.** Se pinta con `textContent`.
//   - **Sin red.** El layout y los `@string` se leen del OPFS del propio proyecto.
//
// Cada marco (editor y Pantalla) tiene cuatro aristas y cuatro esquinas: un tirador horizontal
// cambia el ancho y uno vertical el alto; las esquinas cambian los dos. Es preferencia de ventana.
//
// Sobre la lectura «Vista previa» hay un modo **editar** (lápiz): añade nodos, los reordena en un
// LinearLayout o les fija márgenes en un marco, los borra y edita sus propiedades, escribiendo el
// XML del editor con `layout-editor.js` (puro). La paleta, la ficha de propiedades y el visor de
// jerarquía son capas flotantes sobre el dibujo: no comprimen el canvas. Un tipo se puede arrastrar
// desde la paleta al punto donde se suelta (con indicador de destino) y un ImageView puede recibir
// un PNG del disco. El modo editar tiene su propio historial (Ctrl+Z/Ctrl+Mayús+Z) y el panel sigue
// sin tocar el documento: se lo pide a `EDITOR.cambiar`.
//
// Funciones puras, probadas en node (`prueba.js`): `medidaValida`, `anchoValido`,
// `cajaRedimensionada`, `esRutaDeLayout`, `candidatosDeLayout`, `resumenEjecucion`,
// `indiceDiagnosticosPorAviso`, `oyentesDeModelo` y `nodoEnPunto`. El modelo en vivo se prueba en
// `vista-xml.js`. La carpeta de OPFS y el documento activo llegan por el objeto de dependencias: no
// importa `pestana.js`.
import { crearPuenteArchivoStudio } from "./archivo-compartido-studio.mjs";
import {
  pintarModelo, modeloActual, EVENTO_PREVIA, modeloDeSalida, pintarVistaPrevia, nodosAplanados,
  textoDeNodo, rectsEscalados, escalaPara, MENSAJE_SIN_MODELO, textoDelModelo,
  modeloConMinimos, mensajeVistaPrevia, recortaACaja, maxDesplazamiento,
} from "./vista-previa.js";
import { modeloDeLayout, decodificarEntidades, paddingDe, contenedorDe, atributoLocal } from "./vista-xml.js";
import {
  insertarElemento, moverEnMarco, reordenarHijo, borrarElemento,
  leerPropiedades, escribirPropiedad, tiposRaizDisponibles, cambiarTipoRaiz,
  iconosSistema, tamanoDeTipo,
} from "./layout-editor.js";
import { RUTA_ULTIMA_APK, leerUltimaApk, fechaDeMeta, EVENTO_ULTIMA_APK,
  hashSha256, guardarUltimaApkBytes } from "./ultima-apk.js";
import { fuenteDeOyente, mapaDeFuentesSigueVigente } from "./listener-source-map.js";
// Los SVG de los botones son literales de aquí, pero la CSP exige TrustedHTML también para ellos.
import { htmlConfiable } from "./tt.js";
// Los permisos se leen del manifiesto real y se entregan al motor como banderas `--permiso`.
import { banderasPermisos, etiquetaPermiso, guardarDecision, leerDecision, borrarDecision,
  permisosDeApk, permisosDeManifiesto, rutasPermiso } from "./permisos.js";
// El registro de apks instaladas vive en OPFS y lo escribe la página, no el worker. El panel lo
// alimenta cuando una APK soltada o un AAB convertido da un modelo válido; el launcher lo lee y abre.
import { registrar, EVENTO_INSTALADAS, romDeInstaladas } from "./instaladas.js";
import { conBloqueoInstaladas } from "./instaladas-sesion.js";
import { textoIdioma } from "./idioma.js";
// Geometría y constantes compartidas con los módulos flotantes (§340). Se importan, no se
// redefinen: `paneles.js` es puro y no importa de aquí, así que no hay ciclo ESM.
import {
  ANCHO_POR_DEFECTO, ANCHO_MINIMO, ANCHO_MAXIMO, ALTO_MINIMO, LADO_POR_DEFECTO, LADO_MINIMO,
  LADO_ALTO_MINIMO, BORDES, BORDE_POR_DEFECTO, medidaValida, numeroOpcional, cajaRedimensionada,
  cajaAcoplada, MODULOS, instanciaModulo, reducirPanel, clavesDePanel, estadoDePreferencia,
  preferenciaDeEstado, siguienteZ, ordenZFlotantes,
} from "./paneles.js";
// La consola tipo LogCat: el buffer acumula la ejecución y el DOM solo pinta desde él. `consola.js`
// sigue llevando los colores ANSI y los enlaces `ruta:línea` de los comandos de compilación.
import { iniciarRegistro, siguienteSesion, reiniciarDedupe, registrarEvento, entradas,
  hayErrorReciente, formatoTiempo } from "./registro-sesion.js";
iniciarRegistro();
// TextEncoder no conserva estado entre llamadas: una instancia compartida evita crear un objeto
// por tecla en la ruta de entrada UTF-8 del terminal.
const CODIFICADOR_UTF8 = new TextEncoder();

// Persistencia de la vista dividida. Son preferencias de esta ventana, no del proyecto.
const CLAVE_ANCHO = "apkc-studio/previa-ancho";
const CLAVE_ALTO = "apkc-studio/previa-alto";
const CLAVE_ARRIBA = "apkc-studio/previa-arriba";
const CLAVE_VISIBLE = "apkc-studio/previa-visible";
const CLAVE_MODO = "apkc-studio/previa-modo";
const CLAVE_PERFIL_SISTEMA = "apkc-studio/preview-system-profile";
const RUTA_PERFIL_SISTEMA = "/sdk/android-system-profile.zip";
const MAX_PERFIL_SISTEMA_BYTES = 257 * 1024 * 1024;
// Filtro de nivel de la consola tipo LogCat: oculta filas ya pintadas, sin repintar el buffer.
// La clave antigua se lee como migración; la nueva serie separa las cuatro consolas (registro y
// salida de la app, en el panel y en Pantalla). Un solo filtro global hacía que elegir ERROR en el
// registro cambiara sin avisar la consola de la app y la otra superficie.
const CLAVE_NIVEL_FILTRO = "apkc-studio/registro-nivel";
const NIVELES_FILTRO = ["TODO", "INFO", "WARN", "ERROR"];
const GRUPOS_FILTRO = ["panel/registro", "panel/consola", "vista/registro", "vista/consola"];
const filtroNivel = Object.fromEntries(GRUPOS_FILTRO.map((grupo) => [grupo, "TODO"]));

function claveFiltro(grupo) {
  return CLAVE_NIVEL_FILTRO + "/" + grupo;
}

function grupoDeFiltro(nodo) {
  if (!nodo || typeof nodo.closest !== "function") return null;
  const seccion = nodo.closest("[data-seccion]");
  const consola = seccion ? seccion.dataset.seccion : "";
  if (consola !== "registro" && consola !== "consola") return null;
  const superficie = nodo.closest("#previa-inspector") ? "panel" : "vista";
  return superficie + "/" + consola;
}
// La miniatura flotante es una opción añadida. Cada clave tiene un solo formato y se valida con
// lista blanca y `Object.hasOwn`, como `temas.js`: un valor heredado o corrupto cae al defecto.
const CLAVE_FLOTANTE = "apkc-studio/previa-flotante";
const CLAVE_FLOTANTE_MODO = "apkc-studio/previa-flotante-modo";
const CLAVE_FLOTANTE_OPACIDAD = "apkc-studio/previa-flotante-opacidad";
const CLAVE_FLOTANTE_TAMANO = "apkc-studio/previa-flotante-tamano";
const CLAVE_FLOTANTE_POSICION = "apkc-studio/previa-flotante-posicion";
const VALORES_FLOTANTE = { activo: 1, inactivo: 1 };
const VALORES_MODO_FLOTANTE = { adicional: 1, "en-vez": 1 };
const OPACIDADES_FLOTANTES = { "0.7": 1, "0.85": 1, "1": 1 };
const OPACIDAD_FLOTANTE_DEFECTO = "0.85";
const TAMANO_FLOTANTE_MIN = 110;
const TAMANO_FLOTANTE_MAX = 300;
// Entra en el MISMO bucle de pintado que las dos superficies: no es una superficie completa (no
// tiene consola, pulsos ni intercambio) y no duplica el contorno de selección.
const PINTURAS_EXTRA = [{ canvasVivo: "previa-flotante-canvas" }];
// la columna de estado y consola de la vista Pantalla se mide aparte
const CLAVE_LADO = "apkc-studio/previa-lado";
const CLAVE_LADO_ALTO = "apkc-studio/previa-lado-alto";
const CLAVE_LADO_ARRIBA = "apkc-studio/previa-lado-arriba";
// el emulador guarda su energía, el tamaño de pantalla y si el inspector está abierto. Son
// preferencias de la ventana: apagar o cambiar de tamaño no toca la última apk ni el proyecto.
const CLAVE_ENERGIA = "apkc-studio/previa-energia";
const CLAVE_PANTALLA = "apkc-studio/previa-pantalla";
const CLAVE_INSPECTOR_PANEL = "apkc-studio/previa-inspector";
const CLAVE_INSPECTOR_VISTA = "apkc-studio/vista-inspector";
// la consola de la vista Pantalla es una capa desprendida: su modo, su borde y su posición son
// preferencias de la ventana, como el tamaño (que ya guardan CLAVE_LADO y CLAVE_LADO_ALTO)
const CLAVE_LADO_MODO = "apkc-studio/previa-lado-modo";
const CLAVE_LADO_BORDE = "apkc-studio/previa-lado-borde";
const CLAVE_LADO_X = "apkc-studio/previa-lado-x";
const CLAVE_LADO_Y = "apkc-studio/previa-lado-y";
// el registro y la consola del panel del editor son la otra capa desprendida: mismo modo, borde y
// posición, más su propio tamaño libre (el de Pantalla ya vive en CLAVE_LADO/CLAVE_LADO_ALTO)
const CLAVE_PANEL_MODO = "apkc-studio/previa-inspector-modo";
const CLAVE_PANEL_BORDE = "apkc-studio/previa-inspector-borde";
const CLAVE_PANEL_X = "apkc-studio/previa-inspector-x";
const CLAVE_PANEL_Y = "apkc-studio/previa-inspector-y";
const CLAVE_PANEL_ANCHO = "apkc-studio/previa-inspector-ancho";
const CLAVE_PANEL_ALTO = "apkc-studio/previa-inspector-alto";
const MODO_LIBRE = "libre";
const MODO_ACOPLADO = "acoplado";
const MODO_MINIMIZADO = "minimizado";
// la consola se puede acoplar a los cuatro bordes de la ventana; el borde elegido se guarda con el
// modo, así que una recarga devuelve la capa al mismo sitio y con el mismo tamaño
export function bordeValido(pedido) {
  return BORDES.includes(pedido) ? pedido : BORDE_POR_DEFECTO;
}
// el editor nunca baja de 280 px: el tirador no puede dejarlo en una rendija
const EDITOR_MINIMO = 280;
const LADO_MAXIMO = 560;
// el teléfono de la vista Pantalla no se queda sin ancho aunque el panel crezca
const VISTA_MINIMO = 280;
const ESTRECHO = "(max-width: 760px)";
const PASO = 16;
const PASO_GRANDE = 48;
const ESPERA_TECLEO = 350;
const ESPERA_DOCUMENTO = 160;
const ESPERA_ARBOL = 400;
const ESPERA_PREVIA = 120;
// el tecleo se reúne en una sola pasada del intérprete: escribir cada letra repetiría el guion
// completo en wasm, y lo que importa es el texto final que ve la app
const ESPERA_ESCRITURA = 220;
// los tipos que aceptan teclado del usuario, los mismos que `admiteTecleo` de apkc preview. Un toque
// sobre uno de ellos se consume en el campo, no se entrega al OnClickListener del contenedor.
const TIPOS_CON_TECLADO = new Set([
  "EditText", "AutoCompleteTextView", "MultiAutoCompleteTextView", "TextInputEditText",
]);

const MENSAJE_SIN_EJECUCION = "El modelo no trae ejecución: el apk se leyó con --sin-ejecutar o no " +
  "tiene classes.dex. Sin capturas ni avisos.";
const MENSAJE_SIN_LAYOUT = "El proyecto no tiene ningún res/layout/*.xml. Crea un layout en el " +
  "explorador o abre uno para verlo aquí.";
const MENSAJE_SIN_ABRIR = "Abre un res/layout/*.xml en el editor para ver aquí el layout dibujado, " +
  "sin compilar.";
const MENSAJE_SIN_PULSOS = "Compila el proyecto (Editor → Compilar → Compilar debug) para ver las " +
  "vistas que responden a un clic.";
const MENSAJE_APAGADO = "Emulador apagado. Enciéndelo para volver a ejecutar la última APK " +
  "guardada, sin compilar.";
const MENSAJE_SIN_ULTIMA = "No hay ninguna última APK guardada todavía: compila una vez y el build " +
  "dejará una copia estable para el emulador.";
const PANTALLAS = {
  "360x640": { ancho: 360, alto: 640 },
  "411x823": { ancho: 411, alto: 823 },
};
const PANTALLA_POR_DEFECTO = { ancho: 360, alto: 640 };

export function anchoValido(pedido, minimo, maximo) {
  return medidaValida(pedido, minimo, maximo, ANCHO_POR_DEFECTO);
}

export function esRutaDeLayout(ruta) {
  return typeof ruta === "string" && /\/res\/layout[^/]*\/[^/]+\.xml$/i.test(ruta);
}

// El layout del proyecto es `res/layout*` en su raíz. `build/res/layout/...` es la copia que deja
// una compilación: mostrarla sería enseñar un fichero generado como si fuera el que se edita.
function esDelProyecto(ruta, base) {
  return esRutaDeLayout(ruta) && ruta.startsWith(base + "/res/layout");
}

// Las rutas candidatas, en el orden en que se intentan: primero lo que se está editando, después lo
// que dice el modelo de `apkc preview` y, si hay árbol, sus layouts (main.xml primero).
export function candidatosDeLayout({ abierta, layout, nodos, proyecto } = {}) {
  const base = typeof proyecto === "string" && proyecto.trim()
    ? proyecto.trim().replace(/\/+$/, "") : "/proyecto";
  const lista = [];
  const mete = (ruta) => {
    if (typeof ruta !== "string") return;
    let r = ruta.trim().replace(/^\/+/, "");
    if (!r) return;
    if (!/^res\//.test(r)) r = "res/layout/" + r;
    if (!/\.xml$/i.test(r)) r += ".xml";
    const completa = base + "/" + r;
    if (!lista.includes(completa)) lista.push(completa);
  };
  if (esDelProyecto(abierta, base)) lista.push(abierta);
  if (typeof layout === "string" && layout.trim()) mete(layout);
  const conocidos = Array.isArray(nodos) ? nodos.filter((ruta) => esDelProyecto(ruta, base)) : [];
  if (!conocidos.length) return lista;
  const orden = [...conocidos].sort((a, b) => {
    const mainA = /\/layout\/main\.xml$/i.test(a) ? 0 : 1;
    const mainB = /\/layout\/main\.xml$/i.test(b) ? 0 : 1;
    return mainA - mainB || a.localeCompare(b);
  });
  for (const ruta of orden) if (!lista.includes(ruta)) lista.push(ruta);
  // con el árbol delante, un candidato que no existe no se intenta
  return lista.filter((ruta) => conocidos.includes(ruta));
}

// El bloque `ejecucion` del modelo, acotado y con tipos seguros. Devuelve null cuando no hay
// ejecución (modelo sin `ejecucion`), que es distinto de «ejecutó y no capturó nada».
const ESTADOS_INSPECCION_ELF = new Set(["compatible", "mismatch", "malformada", "no_inspeccionada"]);
const ESTADOS_ANALISIS_ELF = new Set(["completo", "omitido_tamano", "omitido_presupuesto",
  "omitido_limite_real", "error"]);

export function inventarioNativoDeModelo(modelo) {
  const entradas = modelo && typeof modelo === "object" && Array.isArray(modelo.nativos)
    ? modelo.nativos : [];
  return entradas
    .filter((entrada) => entrada && typeof entrada === "object")
    .map((entrada) => {
      const ruta = typeof entrada.ruta === "string" ? entrada.ruta : "";
      const abi = typeof entrada.abi === "string" ? entrada.abi : "";
      const bytes = Number(entrada.tamano);
      const normalizada = {
        ruta,
        abi,
        tamano: Number.isFinite(bytes) && bytes >= 0 ? Math.floor(bytes) : 0,
      };
      const elf = entrada.elf && typeof entrada.elf === "object" && !Array.isArray(entrada.elf)
        ? entrada.elf : null;
      if (elf) {
        const entero = (valor) => Number.isInteger(valor) && valor >= 0 && valor <= 0xffff ? valor : null;
        normalizada.elf = {
          estado: ESTADOS_INSPECCION_ELF.has(elf.estado) ? elf.estado : "no_inspeccionada",
          formato: typeof elf.formato === "string" ? elf.formato.slice(0, 16) : "",
          orden: typeof elf.orden === "string" ? elf.orden.slice(0, 16) : "",
          tipo: entero(elf.tipo),
          maquina: entero(elf.maquina),
          motivo: typeof elf.motivo === "string" ? elf.motivo.slice(0, 240) : "",
          analisis: ESTADOS_ANALISIS_ELF.has(elf.analisis) ? elf.analisis : "",
          dependencias: Array.isArray(elf.dependencias)
            ? elf.dependencias.filter((e) => typeof e === "string").slice(0, 32).map((e) => e.slice(0, 256)) : [],
          jniOnLoad: elf.jniOnLoad === true,
          simbolosJava: Array.isArray(elf.simbolosJava)
            ? elf.simbolosJava.filter((e) => typeof e === "string").slice(0, 64).map((e) => e.slice(0, 256)) : [],
          detallesRecortados: elf.detallesRecortados === true,
        };
      }
      return normalizada;
    })
    .filter((entrada) => entrada.ruta.startsWith("lib/") && entrada.ruta.endsWith(".so") && entrada.abi);
}

// `compatible` describe únicamente la cabecera y la ABI del directorio; nunca promete que dlopen
// pueda resolver dependencias, relocaciones, Bionic ni símbolos JNI.
export function resumenInspeccionELF(elf) {
  const etiquetas = {
    compatible: "cabecera ELF coincide con ABI de ruta; carga no validada",
    mismatch: "cabecera ELF no coincide con ABI de ruta",
    malformada: "cabecera ELF malformada",
    no_inspeccionada: "cabecera ELF no inspeccionada",
  };
  if (!elf || typeof elf !== "object") return "cabecera ELF no informada";
  const estado = etiquetas[elf.estado] || etiquetas.no_inspeccionada;
  const partes = [estado];
  if (typeof elf.analisis === "string" && elf.analisis === "completo") {
    partes.push("DT_NEEDED: " + (Array.isArray(elf.dependencias) ? elf.dependencias.join(", ") || "ninguna" : "ninguna"));
    partes.push("JNI_OnLoad: " + (elf.jniOnLoad === true ? "presente" : "no hallado"));
    partes.push("Java_*: " + (Array.isArray(elf.simbolosJava) ? elf.simbolosJava.join(", ") || "ninguno" : "ninguno"));
    if (elf.detallesRecortados) partes.push("listas recortadas");
  } else if (typeof elf.analisis === "string" && elf.analisis) {
    partes.push("análisis de símbolos " + elf.analisis);
  }
  if (typeof elf.motivo === "string" && elf.motivo) partes.push(elf.motivo);
  return partes.join(" · ");
}

// Relaciona la solicitud de carga registrada por el intérprete con el inventario de nombres/ABI
// del ZIP. Solo usa metadatos del directorio central; una coincidencia tampoco implica ejecución.
export function relacionaIntentosNativos(intentos, nativos) {
  const archivos = Array.isArray(nativos) ? nativos : [];
  return (Array.isArray(intentos) ? intentos : [])
    .filter((intento) => intento && typeof intento === "object")
    .map((intento) => {
      const biblioteca = typeof intento.biblioteca === "string" ? intento.biblioteca : "";
      const coincidencias = biblioteca
        ? archivos.filter((entrada) => entrada && entrada.ruta.split("/").pop() === biblioteca)
        : [];
      return {
        funcion: typeof intento.funcion === "string" ? intento.funcion : "",
        solicitada: typeof intento.solicitada === "string" ? intento.solicitada : "",
        biblioteca,
        actividad: typeof intento.actividad === "string" ? intento.actividad : "",
        metodo: typeof intento.metodo === "string" ? intento.metodo : "",
        estado: typeof intento.estado === "string" ? intento.estado : "no_cargada",
        coincidencias: coincidencias.map((entrada) => ({ ruta: entrada.ruta, abi: entrada.abi })),
        relacion: biblioteca ? (coincidencias.length ? "incluida-no-cargada" : "ausente-en-apk") : "sin-nombre",
      };
    })
    .filter((intento) => intento.funcion || intento.solicitada);
}

export function resumenEjecucion(modelo) {
  const ejecucion = modelo && typeof modelo === "object" ? modelo.ejecucion : null;
  if (!ejecucion || typeof ejecucion !== "object") return null;
  const comoTexto = (v) => (typeof v === "string" ? v : "");
  const comoCuenta = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  const terminales = terminalesDeEjecucion(ejecucion.terminales);
  const dexCargados = (Array.isArray(modelo.dexCargados) ? modelo.dexCargados : [])
    .filter((nombre) => typeof nombre === "string" && nombre.trim() !== "");
  const nativos = inventarioNativoDeModelo(modelo);
  const intentosNativos = relacionaIntentosNativos(ejecucion.intentosNativos, nativos);
  // Sin recortes: el emulador conserva toda la ejecución, como un dispositivo. Lo que se muestra
  // es lo que ocurrió, desde el primer clic hasta el último.
  const capturas = (Array.isArray(ejecucion.capturas) ? ejecucion.capturas : [])
    .filter((c) => c && typeof c === "object")
    .map((c) => ({ origen: comoTexto(c.origen), id: comoTexto(c.id), texto: comoTexto(c.texto) }))
    .filter((c) => c.origen || c.texto !== "");
  const avisos = (Array.isArray(ejecucion.avisos) ? ejecucion.avisos : [])
    .map(comoTexto)
    .filter((a) => a.trim() !== "");
  const diagnosticos = (Array.isArray(ejecucion.diagnosticos) ? ejecucion.diagnosticos : [])
    .filter((d) => d && typeof d === "object")
    .map((d) => ({
      categoria: comoTexto(d.categoria), codigo: comoTexto(d.codigo), origen: comoTexto(d.origen),
      actividad: comoTexto(d.actividad), metodo: comoTexto(d.metodo), mensaje: comoTexto(d.mensaje),
    }))
    .filter((d) => d.categoria || d.codigo || d.mensaje);
  const cortes = (Array.isArray(ejecucion.cortes) ? ejecucion.cortes : [])
    .filter((c) => c && typeof c === "object")
    .map((c) => ({
      tipo: comoTexto(c.tipo),
      actividad: comoTexto(c.actividad),
      metodo: comoTexto(c.metodo),
      destino: comoTexto(c.destino),
      ejecutados: comoCuenta(c.ejecutados),
      limite: comoCuenta(c.limite),
      tarea: comoTexto(c.tarea),
      relojSolicitado: comoCuenta(c.relojSolicitado),
      relojAlcanzado: comoCuenta(c.relojAlcanzado),
      detalle: comoTexto(c.detalle),
    }))
    .filter((c) => c.tipo || c.detalle);
  // la consola de la app es un canal aparte del registro: cada línea lleva su origen y el orden en
  // que se emitió, porque el reloj lógico no da una hora de pared y esa hora no se finge
  const consola = (Array.isArray(ejecucion.consola) ? ejecucion.consola : [])
    .filter((l) => l && typeof l === "object")
    .map((l) => ({ origen: comoTexto(l.origen), texto: comoTexto(l.texto), secuencia: comoCuenta(l.secuencia) }))
    .filter((l) => l.origen || l.texto !== "");
  const pulsaciones = (Array.isArray(ejecucion.pulsaciones) ? ejecucion.pulsaciones : [])
    .map(comoTexto)
    .filter((p) => p.trim() !== "");
  const oyentes = (Array.isArray(ejecucion.oyentes) ? ejecucion.oyentes : [])
    .filter((o) => o && typeof o === "object")
    .map((o) => ({ id: comoTexto(o.id), idRef: comoTexto(o.idRef) }))
    .filter((o) => o.id || o.idRef);
  // los hot swaps del guion: qué método se reemplazó o se añadió. `existia` es del JSON y se
  // normaliza a booleano para que el registro no tenga que adivinar; un objeto sin clase ni método
  // no es un intercambio y no se pinta.
  const intercambios = (Array.isArray(ejecucion.intercambios) ? ejecucion.intercambios : [])
    .filter((c) => c && typeof c === "object")
    .map((c) => ({
      clase: comoTexto(c.clase), metodo: comoTexto(c.metodo), proto: comoTexto(c.proto),
      existia: c.existia === true,
    }))
    .filter((c) => c.clase || c.metodo);
  // el Toast es efímero: el intérprete publica el último en `toast` y deja todas sus líneas en
  // `consola`. El panel lo enseña sobre el teléfono unos segundos; la consola conserva el historial.
  const toast = comoTexto(ejecucion.toast);
  // el menú de opciones es un dato aparte del árbol: el intérprete publica lo que la app añadió con
  // `menu.add`, con su id `menu/N` y su título. `abierto` dice si el último `--menu` lo dejó
  // desplegado y `seleccionado`, qué ítem se pulsó. Sin `ejecucion.menu` no hay nada que enseñar.
  const menu = (() => {
    const crudo = ejecucion.menu;
    if (!crudo || typeof crudo !== "object") return null;
    const items = (Array.isArray(crudo.items) ? crudo.items : [])
      .filter((i) => i && typeof i === "object")
      .map((i) => ({
        id: comoTexto(i.id),
        titulo: comoTexto(i.titulo),
        itemId: Number.isFinite(Number(i.itemId)) ? Number(i.itemId) : 0,
      }))
      .filter((i) => i.id);
    return { abierto: crudo.abierto === true, items, seleccionado: comoTexto(crudo.seleccionado) };
  })();
  return {
    actividad: comoTexto(ejecucion.actividad),
    metodo: comoTexto(ejecucion.metodo),
    dexCargados,
    nativos,
    intentosNativos,
    pasos: comoCuenta(ejecucion.pasos),
    interacciones: comoCuenta(ejecucion.interacciones),
    capturas,
    consola,
    pulsaciones,
    oyentes,
    intercambios,
    menu,
    terminales,
    toast,
    avisos,
    diagnosticos,
    cortes,
    error: comoTexto(ejecucion.error),
  };
}

// Agrupa en una pasada los diagnósticos por el texto del aviso legacy. El panel puede reunir miles
// de diagnósticos entre pantallas; filtrar el array completo por cada aviso convertía el pintado en
// O(avisos × diagnósticos). Se conserva el primer diagnóstico para la etiqueta y los contextos
// distintos en orden de llegada.
export function indiceDiagnosticosPorAviso(diagnosticos) {
  const indice = new Map();
  for (const diagnostico of Array.isArray(diagnosticos) ? diagnosticos : []) {
    if (!diagnostico || typeof diagnostico !== "object" ||
        typeof diagnostico.mensaje !== "string" || diagnostico.mensaje === "") continue;
    let grupo = indice.get(diagnostico.mensaje);
    if (!grupo) {
      grupo = { diagnostico, contextos: new Set() };
      indice.set(diagnostico.mensaje, grupo);
    }
    const contexto = [
      diagnostico.actividad ? "actividad " + diagnostico.actividad : "",
      diagnostico.metodo ? "desde " + diagnostico.metodo : "",
      diagnostico.origen ? "objetivo " + diagnostico.origen : "",
    ].filter(Boolean).join(" · ");
    if (contexto) grupo.contextos.add(contexto);
  }
  return indice;
}

// Los ítems del menú de opciones que publicó el intérprete, ya acotados y con tipos seguros.
// Devuelve null cuando el modelo no trae menú (no se abrió o la app no tiene
// `onCreateOptionsMenu`), que es distinto de un menú vacío.
export function menuDeModelo(modelo) {
  const resumen = resumenEjecucion(modelo);
  return resumen ? resumen.menu : null;
}

// §290: `values-es` y `values-es-rMX` son los dos bloques medidos; `""` conserva la base. La
// validación vive aquí, en producción, para que ninguna orden pueda colar un idioma sin medir.
const LOCALES_DE_LA_APP = Object.freeze(["", "es", "es-MX"]);
export function localeValido(valor) {
  return typeof valor === "string" && LOCALES_DE_LA_APP.includes(valor);
}

export function caracteristicasDeEntrada(valor) {
  const lista = Array.isArray(valor) ? valor : String(valor || "").split(/[\n,;]/);
  return [...new Set(lista.map((x) => String(x || "").trim()).filter(Boolean))];
}

// La identidad de una decisión de permisos es paquete y SHA-256 de la apk, NUNCA la ruta: todas
// las apks instaladas se escriben en `/previa-soltada/apk-soltado.apk`, así que buscar por ruta
// heredaba la decisión más reciente de otra app. Es función pura para que el diálogo, el arranque
// y una prueba puedan derivar la misma clave sin adivinarla.
export function identidadPermisos(paquete, hash) {
  return String(paquete || "sin-paquete") + "|" + String(hash || "sin-hash");
}

// La línea de arranque de `apkc preview`: la apk, sin guion. Con sesión viva los pasos ya no se
// repiten —el intérprete conserva la máquina—, así que esta forma solo se usa para nacer de cero.
// El parámetro `guion` sigue en la firma por compatibilidad con quien la llamaba al arrancar; se
// ignora a propósito para que ninguna orden pueda reenviar los clics anteriores por aquí. El cuarto
// argumento, opcional, son los permisos concedidos: viajan como `--permiso` repetible, delante de
// la apk, igual que en el comando de una pasada.
export function argvDePrevia(guion, apk, locale = "", concedidos = [], rom = "", features = [], perfilSistema = "") {
  const argv = ["preview"];
  if (localeValido(locale) && locale !== "") argv.push("--locale", locale);
  argv.push(...banderasPermisos(concedidos));
  // La ROM de las instaladas viaja como `--rom <ruta>` delante de la apk. Sin ruta no se añade
  // nada: los llamadores antiguos producen exactamente el mismo argv que antes.
  if (typeof rom === "string" && rom) argv.push("--rom", rom);
  if (typeof perfilSistema === "string" && perfilSistema) argv.push("--perfil-sistema", perfilSistema);
  for (const feature of caracteristicasDeEntrada(features)) argv.push("--caracteristica", feature);
  argv.push(String(apk));
  return argv;
}

// La forma de cada paso del guion, compartida por el arranque clásico (sin sesión) y por la orden
// nueva. Un clic es `--pulsar`, desplegar el menú es `--menu`, elegir un ítem es `--menu-item menu/N`,
// teclear es `--escribir id/texto` y el hot swap es `--intercambiar clase/metodo(proto)=fichero.dex`.
// El swap que nace de un build lleva además `--intercambiar-recursos build/app.apk` en la MISMA orden:
// el apk se ha escrito antes en la zona OPFS de la sesión y el intérprete re-parsea ARSC/AXML sin
// reiniciar. El swap avanzado de un dex suelto no lo lleva, porque no hay apk nuevo que repintar.

// El apk del hot swap solo puede venir del `build/` de la propia pestaña. `fs-fragmento.js` acota
// la raíz a `/`, pero la ruta cruza un postMessage y no hay que fiarse de ella: se rechaza la barra
// inicial, las barras inversas, cualquier `..` y todo lo que no empiece por `build/`. Una ruta
// rechazada se omite, así que la orden sigue siendo de solo código, como la del dex suelto.
function rutaDeRecursosValida(ruta) {
  if (typeof ruta !== "string" || !ruta || ruta.startsWith("/") || ruta.includes("\\")) return false;
  const partes = ruta.split("/");
  return partes.length >= 2 && partes[0] === "build" &&
    partes.every((parte) => parte !== "" && parte !== "." && parte !== "..");
}

function argvDePasos(pasos) {
  const argv = [];
  for (const paso of Array.isArray(pasos) ? pasos : []) {
    const tipo = paso && paso.tipo;
    if (tipo === "menu") argv.push("--menu");
    else if (tipo === "menu-item") argv.push("--menu-item", String(paso.valor));
    else if (tipo === "escribir") {
      // `--escribir id/texto` entrega el texto como si el usuario lo tecleara; el idRef numérico no
      // lleva barras, así que la primera separa el id del texto (que sí puede llevarlas y tildes)
      const texto = paso.valor == null ? "" : String(paso.valor);
      argv.push("--escribir", String(paso.idRef) + "/" + texto);
    }
    else if (tipo === "intercambiar") {
      argv.push("--intercambiar", String(paso.firma) + "=" + String(paso.ruta));
      if (paso.recursosRuta && rutaDeRecursosValida(paso.recursosRuta)) {
        argv.push("--intercambiar-recursos", String(paso.recursosRuta));
      }
    } else if (tipo === "intercambiar-recursos") {
      if (!rutaDeRecursosValida(paso.recursosRuta)) throw new Error("ruta de recursos inválida");
      argv.push("--intercambiar-recursos", paso.recursosRuta);
    } else argv.push("--pulsar", String(paso && paso.valor));
  }
  return argv;
}

// Una sola orden para una sesión ya viva. La apk NO viaja: el worker guardó la ruta del `preview`
// que abrió la sesión y la usa al crear la instancia. `idSesion` es el contrato con el bucle Go:
// la misma máquina para todos los pasos, sin repetir los anteriores.
export function argvDeOrden(paso, idSesion) {
  return ["preview", "--sesion", String(idSesion), ...argvDePasos([paso])];
}

export const LIMITE_PTY_BYTES = 1 << 20;

export function terminalesDeEjecucion(terminales) {
  return (Array.isArray(terminales) ? terminales : []).slice(-16)
    .filter((terminal) => terminal && typeof terminal === "object" &&
      Number.isSafeInteger(terminal.fd) && terminal.fd >= 0 &&
      Number.isSafeInteger(terminal.pid) && terminal.pid > 0)
    .map((terminal) => {
      const output = typeof terminal.output === "string"
        ? terminal.output.slice(-LIMITE_PTY_BYTES) : "";
      return {
        fd: terminal.fd,
        pid: terminal.pid,
        rows: Number.isInteger(terminal.rows) && terminal.rows > 0 ? terminal.rows : 0,
        columns: Number.isInteger(terminal.columns) && terminal.columns > 0 ? terminal.columns : 0,
        xPixels: Number.isInteger(terminal.xPixels) && terminal.xPixels > 0 ? terminal.xPixels : 0,
        yPixels: Number.isInteger(terminal.yPixels) && terminal.yPixels > 0 ? terminal.yPixels : 0,
        running: terminal.running === true,
        connected: terminal.connected === true,
        output,
        outputBase64: output ? "" : typeof terminal.outputBase64 === "string"
          ? terminal.outputBase64.slice(-Math.ceil(LIMITE_PTY_BYTES * 4 / 3)) : "",
      };
    });
}

// Las PTY ARM64 pueden emitir controles C1 junto con texto UTF-8 (por ejemplo al escribir el
// prompt de Termux). Un byte inválido no vuelve binario todo el transcript: decodifica con U+FFFD
// para conservar legible el resto, y deja textContent a cargo del DOM.
export function textoDeTerminal(terminal) {
  if (!terminal || typeof terminal !== "object") return "";
  if (typeof terminal.output === "string" && terminal.output) return terminal.output;
  const encoded = typeof terminal.outputBase64 === "string" ? terminal.outputBase64 : "";
  if (!encoded) return "";
  try {
    const raw = atob(encoded);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  } catch (error) {
    return "[salida binaria Base64]\n" + encoded;
  }
}

function base64DeBytes(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("la entrada PTY debe ser Uint8Array");
  if (bytes.byteLength > LIMITE_PTY_BYTES) throw new RangeError("la entrada PTY supera 1 MiB");
  if (typeof btoa !== "function") throw new Error("el navegador no ofrece codificación Base64");
  let binario = "";
  const bloque = 0x8000;
  for (let inicio = 0; inicio < bytes.length; inicio += bloque) {
    binario += String.fromCharCode(...bytes.subarray(inicio, inicio + bloque));
  }
  return btoa(binario);
}

export function argvDeEscrituraPTY(idSesion, fd, pid, bytes) {
  if (!Number.isSafeInteger(fd) || fd < 0) throw new RangeError("descriptor PTY inválido");
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new RangeError("PID de PTY inválido");
  return ["preview", "--sesion", String(idSesion), "--pty-escribir",
    fd + ":" + pid + ":" + base64DeBytes(bytes)];
}

export function dimensionarTerminalPTY(ancho, alto, anchoCaracter, altoLinea, pixelRatio = 1) {
  const numero = (valor, porDefecto) => Number.isFinite(Number(valor)) ? Number(valor) : porDefecto;
  const columnas = Math.floor(Math.max(0, numero(ancho, 0)) / Math.max(0.01, numero(anchoCaracter, 1)));
  const filas = Math.floor(Math.max(0, numero(alto, 0)) / Math.max(0.01, numero(altoLinea, 1)));
  const ratio = Math.max(0.1, Math.min(8, numero(pixelRatio, 1)));
  const pixelesX = Math.round(Math.max(0, numero(ancho, 0)) * ratio);
  const pixelesY = Math.round(Math.max(0, numero(alto, 0)) * ratio);
  return {
    rows: Math.max(1, Math.min(65535, filas)),
    columns: Math.max(1, Math.min(65535, columnas)),
    xPixels: Math.max(0, Math.min(65535, pixelesX)),
    yPixels: Math.max(0, Math.min(65535, pixelesY)),
  };
}

export function argvDeRedimensionarPTY(idSesion, fd, pid, dimensiones) {
  if (!Number.isSafeInteger(fd) || fd < 0) throw new RangeError("descriptor PTY inválido");
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new RangeError("PID de PTY inválido");
  if (!dimensiones || !Number.isSafeInteger(dimensiones.rows) || dimensiones.rows < 1 || dimensiones.rows > 65535 ||
      !Number.isSafeInteger(dimensiones.columns) || dimensiones.columns < 1 || dimensiones.columns > 65535 ||
      !Number.isSafeInteger(dimensiones.xPixels) || dimensiones.xPixels < 0 || dimensiones.xPixels > 65535 ||
      !Number.isSafeInteger(dimensiones.yPixels) || dimensiones.yPixels < 0 || dimensiones.yPixels > 65535) {
    throw new RangeError("tamaño PTY inválido");
  }
  return ["preview", "--sesion", String(idSesion), "--pty-redimensionar",
    fd + ":" + pid + ":" + dimensiones.rows + ":" + dimensiones.columns +
      ":" + dimensiones.xPixels + ":" + dimensiones.yPixels];
}

// La vista previa clásica termina su instancia al publicar el modelo. El botón de terminal abre
// una instancia Go/WASM persistente desde el mismo argv guardado por el hospedador y publica la PTY
// que crea la actividad, sin inventar un descriptor desde JavaScript.
export function argvDeActivacionPTY(idSesion, permisos = []) {
  const id = String(idSesion || "").trim();
  if (!id) throw new TypeError("id de sesión PTY vacío");
  return ["preview", "--sesion", id, ...banderasPermisos(permisos)];
}

// Traduce teclas comunes del navegador a la secuencia que recibe una terminal POSIX. El proceso
// invitado sigue decidiendo su eco, edición de línea y señales a través de su PTY.
export function bytesDeTeclaTerminal(evento) {
  if (!evento || evento.isComposing || evento.metaKey) return null;
  const tecla = String(evento.key || "");
  if (evento.ctrlKey && !evento.altKey) {
    const minuscula = tecla.toLowerCase();
    if (minuscula.length === 1 && minuscula >= "a" && minuscula <= "z") {
      return Uint8Array.of(minuscula.charCodeAt(0) - 96);
    }
    const control = { " ": 0, "@": 0, "[": 27, "\\": 28, "]": 29, "^": 30, "_": 31 }[tecla];
    return control === undefined ? null : Uint8Array.of(control);
  }
  const secuencias = {
    Enter: "\r", Backspace: "\x7f", Tab: evento.shiftKey ? "\x1b[Z" : "\t",
    Escape: "\x1b", ArrowUp: "\x1b[A", ArrowDown: "\x1b[B",
    ArrowRight: "\x1b[C", ArrowLeft: "\x1b[D", Home: "\x1b[H", End: "\x1b[F",
    Insert: "\x1b[2~", Delete: "\x1b[3~", PageUp: "\x1b[5~", PageDown: "\x1b[6~",
    F1: "\x1bOP", F2: "\x1bOQ", F3: "\x1bOR", F4: "\x1bOS",
    F5: "\x1b[15~", F6: "\x1b[17~", F7: "\x1b[18~", F8: "\x1b[19~",
    F9: "\x1b[20~", F10: "\x1b[21~", F11: "\x1b[23~", F12: "\x1b[24~",
  };
  let bytes = secuencias[tecla];
  if (bytes === undefined && tecla.length === 1) bytes = (evento.altKey ? "\x1b" : "") + tecla;
  return bytes === undefined ? null : CODIFICADOR_UTF8.encode(bytes);
}

// Cadencia del pulso de pared que mueve el reloj lógico de la pestaña. Coincide con los 50 ms con
// los que la plantilla `cronometro` se reprograma; el intérprete solo acepta milisegundos enteros y
// no negativos, así que la orden se recorta antes de mandarla.
export const LATIDO_RELOJ_MS = 50;

// Una orden de reloj para la sesión viva: el mismo `--sesion` que un clic, con `--avanzar <ms>`.
// Avanzar no es una interacción: no entra en `guion` ni en `pulsos` y no cambia el id de sesión.
// Es la forma que ya tenía el comando, LA MISMA tanto para el bombeo como para quien avance a mano.
export function argvDeAvance(idSesion, ms = LATIDO_RELOJ_MS) {
  const numero = Number(ms);
  const delta = Number.isFinite(numero) && numero > 0 ? Math.floor(numero) : 0;
  return ["preview", "--sesion", String(idSesion), "--avanzar", String(delta)];
}

// El cronómetro corre cuando el TextView `estado` dice «corriendo - pulsos N». Se lee del MODELO
// publicado por `apkc preview`, no del documento: es estado de la ejecución y viaja en
// `ejecucion.capturas`. Se acepta `id/estado` (el nombre que da la tabla de recursos) y el sufijo
// `/estado` para no depender de la tabla de un apk de prueba.
export function cronometroCorriendo(modelo) {
  if (!modelo || typeof modelo !== "object") return false;
  const resumen = resumenEjecucion(modelo);
  const porCaptura = !!resumen && resumen.capturas.some((c) =>
    (c.id === "estado" || c.id.endsWith("/estado")) && /^corriendo\b/.test(c.texto));
  if (porCaptura) return true;
  // el mismo estado viaja al nodo como `textoDinamico`, que es lo que ve el canvas: si un apk de
  // prueba no trae capturas, el texto pintado sigue bastando para saber que el Runnable corre
  return nodosAplanados(modelo).some(({ nodo }) =>
    typeof nodo.id === "string" && (nodo.id === "estado" || nodo.id.endsWith("/estado")) &&
    /^corriendo\b/.test(String(nodo.textoDinamico || "")));
}

// Bombeo del reloj lógico en la ruta VIVA de la pestaña. No sabe nada del DOM: el panel le entrega
// cómo ejecutar la orden, cómo leer el modelo y un reloj de pared (el del navegador, o uno falso
// en la prueba de node). El reloj no corre solo: lo mueve `--avanzar` con una cadencia de pared
// mientras el modelo siga diciendo que la app tiene un Runnable pendiente. Devuelve el control
// para arrancarlo, pararlo y contar los avances; ninguna prueba lo enciende por su cuenta.
export function crearBombeoReloj({
  ejecutar, modeloActual, idSesion, puedeAvanzar, cadencia = LATIDO_RELOJ_MS,
  estaCorriendo = cronometroCorriendo,
  temporizador = typeof setTimeout === "function" ? setTimeout : null,
  cancelar = typeof clearTimeout === "function" ? clearTimeout : null,
} = {}) {
  let activo = false;
  let enCurso = false;
  let manga = 0;
  let avances = 0;

  // Se reprograma al terminar cada orden, no con un intervalo fijo: así dos golpes de reloj no se
  // amontonan aunque el comando vaya despacio, y el worker sigue con su cola de una orden por vez.
  function programar() {
    if (!activo || manga || typeof temporizador !== "function") return;
    if (typeof modeloActual !== "function" || !estaCorriendo(modeloActual())) return;
    manga = temporizador(latir, cadencia);
  }

  async function latir() {
    manga = 0;
    if (enCurso) { programar(); return; }
    if (!activo || typeof modeloActual !== "function" || !estaCorriendo(modeloActual())) return;
    if (typeof puedeAvanzar === "function" && !puedeAvanzar()) { programar(); return; }
    enCurso = true;
    let bien = false;
    try {
      const id = typeof idSesion === "function" ? idSesion() : idSesion;
      bien = await ejecutar(argvDeAvance(id, cadencia)) !== false;
      if (bien) avances++;
    } catch (e) {
      bien = false;
    } finally {
      enCurso = false;
    }
    // Si el modelo ya no dice «corriendo» (pausa, reinicio, apagado) no se programa otro golpe.
    if (bien) programar();
  }

  return {
    arrancar() { activo = true; programar(); },
    detener() {
      activo = false;
      if (manga && typeof cancelar === "function") cancelar(manga);
      manga = 0;
    },
    latir,
    avances: () => avances,
    activo: () => activo,
  };
}

// Solo para el arranque clásico sin sesión (y para las pruebas de fixture con un binario anterior
// que no entiende `--sesion`). Nadie lo llama cuando ya hay un modelo vivo: ahí se reenviarían los
// pasos anteriores y el timeline volvería a contarlos.
export function argvDeGuion(pasos, apk, rom = "", features = [], perfilSistema = "") {
  const argv = ["preview"];
  // El mismo `--rom` opcional que en el arranque con banderas: la ROM se entrega al nacer la
  // máquina, no se reenvía en cada paso de una sesión ya viva.
  if (typeof rom === "string" && rom) argv.push("--rom", rom);
  if (typeof perfilSistema === "string" && perfilSistema) argv.push("--perfil-sistema", perfilSistema);
  for (const feature of caracteristicasDeEntrada(features)) argv.push("--caracteristica", feature);
  argv.push(...argvDePasos(pasos), String(apk));
  return argv;
}

// El modelo de `apkc preview` trae su pantalla declarada (360×640 dp si no dice otra). El
// selector de tamaño no vuelve a ejecutar la app: reescala el MISMO modelo al tamaño pedido para
// que el lienzo y el marco de la pantalla coincidan. Es una transformación de vista, no una
// medida nueva del layout; por eso conserva el modelo original sin tocarlo.
export function modeloConPantalla(modelo, ancho, alto) {
  if (!modelo || typeof modelo !== "object") return modelo;
  const destinoAncho = Number.isFinite(Number(ancho)) && Number(ancho) > 0
    ? Math.round(Number(ancho)) : PANTALLA_POR_DEFECTO.ancho;
  const destinoAlto = Number.isFinite(Number(alto)) && Number(alto) > 0
    ? Math.round(Number(alto)) : PANTALLA_POR_DEFECTO.alto;
  const pantalla = modelo.pantalla && typeof modelo.pantalla === "object" ? modelo.pantalla : {};
  const baseAncho = Number.isFinite(Number(pantalla.ancho)) && Number(pantalla.ancho) > 0
    ? Number(pantalla.ancho) : destinoAncho;
  const baseAlto = Number.isFinite(Number(pantalla.alto)) && Number(pantalla.alto) > 0
    ? Number(pantalla.alto) : destinoAlto;
  if (baseAncho === destinoAncho && baseAlto === destinoAlto) return modelo;
  const sx = destinoAncho / baseAncho;
  const sy = destinoAlto / baseAlto;
  const escalarRect = (rect) => {
    if (!rect || typeof rect !== "object") return rect;
    const copia = { ...rect };
    for (const clave of ["x", "ancho"]) {
      if (Number.isFinite(Number(rect[clave]))) copia[clave] = Number(rect[clave]) * sx;
    }
    for (const clave of ["y", "alto"]) {
      if (Number.isFinite(Number(rect[clave]))) copia[clave] = Number(rect[clave]) * sy;
    }
    return copia;
  };
  const copiarNodo = (nodo) => {
    if (!nodo || typeof nodo !== "object") return nodo;
    const copia = { ...nodo };
    if (nodo.rect) copia.rect = escalarRect(nodo.rect);
    if (Array.isArray(nodo.hijos)) copia.hijos = nodo.hijos.map(copiarNodo);
    return copia;
  };
  return {
    ...modelo,
    pantalla: {
      x: (Number.isFinite(Number(pantalla.x)) ? Number(pantalla.x) : 0) * sx,
      y: (Number.isFinite(Number(pantalla.y)) ? Number(pantalla.y) : 0) * sy,
      ancho: destinoAncho,
      alto: destinoAlto,
    },
    raiz: copiarNodo(modelo.raiz),
  };
}

// La colocación en un framebuffer más ancho que la pantalla declarada se resuelve con los
// atributos que `apkc preview` publica desde el AXML —medidas declaradas, relleno, peso,
// gravedad, tamaño de texto y recursos— y con la relación entre esa pantalla y el lienzo. Los
// papeles se reconocen por su forma y por sus relaciones entre hermanos, nunca por un id ni por
// una resolución concreta. Con un lienzo proporcional (1:1 o ×2) no hay nada que resolver y el
// modelo se devuelve tal cual, así que esos dos tamaños conservan su escala exacta.
const TIPOS_CAMPO_TEXTO = /^(?:EditText|AutoCompleteTextView|MultiAutoCompleteTextView|TextInputEditText)$/;
const TIPOS_BOTON = /(?:Button|ImageButton)/;

function medidaDeAtributo(valor) {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(?:sp|dp|dip|px)?\s*$/i.exec(String(valor ?? ""));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

// Devuelve el modelo escalado ya colocado. `original` es el modelo sin tocar: de ahí salen los
// atributos declarados, que `modeloConPantalla` conserva en los nodos pero cuya pantalla ya fue
// reescrita al destino. No muta `original`.
export function modeloConGeometriaDeAtributos(escalado, original, ancho, alto) {
  if (!escalado || !original || escalado === original ||
      !escalado.raiz || !original.raiz) return escalado;
  const pan = original.pantalla || {};
  const baseAncho = medidaDeAtributo(pan.ancho) || PANTALLA_POR_DEFECTO.ancho;
  const baseAlto = medidaDeAtributo(pan.alto) || PANTALLA_POR_DEFECTO.alto;
  const destinoAncho = medidaDeAtributo(escalado.pantalla && escalado.pantalla.ancho) || ancho;
  const destinoAlto = medidaDeAtributo(escalado.pantalla && escalado.pantalla.alto) || alto;
  const fx = destinoAncho / baseAncho;
  const fy = destinoAlto / baseAlto;
  if (!Number.isFinite(fx) || !Number.isFinite(fy) || Math.abs(fx - fy) < 0.01) return escalado;
  // La fuente del framebuffer crece con el desajuste de proporción: la pantalla declarada y el
  // lienzo no comparten densidad, y el texto declarado en sp se mide con la densidad del lienzo.
  const factorTexto = 1 + (fx / fy - 1) / 4;

  const pares = [];
  const juntar = (o, e) => {
    if (!o || !e || typeof o !== "object" || typeof e !== "object") return;
    pares.push({ o, e });
    const oh = Array.isArray(o.hijos) ? o.hijos : [];
    const eh = Array.isArray(e.hijos) ? e.hijos : [];
    for (let i = 0; i < Math.min(oh.length, eh.length); i++) juntar(oh[i], eh[i]);
  };
  juntar(original.raiz, escalado.raiz);

  // La cabecera es el contenedor superior que reúne un campo de texto y una acción: es la forma
  // que tiene una barra de herramientas con navegación y búsqueda, sin importar su id ni su app.
  const cabecera = pares.find(({ o }) => {
    const r = o.rect || {};
    if (medidaDeAtributo(r.y) !== 0 ||
        Math.abs((medidaDeAtributo(r.ancho) || 0) - baseAncho) > 1) return false;
    const hijos = Array.isArray(o.hijos) ? o.hijos : [];
    return hijos.some((h) => TIPOS_CAMPO_TEXTO.test(String(h && h.tipo || ""))) &&
      hijos.some((h) => TIPOS_BOTON.test(String(h && h.tipo || "")));
  });
  if (!cabecera) return escalado;
  const hijosCab = pares.filter(({ o, e }) =>
    (cabecera.o.hijos || []).includes(o) && (cabecera.e.hijos || []).includes(e));
  const botones = hijosCab.filter(({ o }) => TIPOS_BOTON.test(String(o.tipo || "")));
  const campo = hijosCab.find(({ o }) => TIPOS_CAMPO_TEXTO.test(String(o.tipo || "")));
  const titulo = hijosCab.find(({ o }) => o !== campo?.o &&
    !TIPOS_BOTON.test(String(o.tipo || "")) && medidaDeAtributo(o.tamTexto) !== null &&
    !!textoDeNodo(o));
  if (!campo || !titulo || botones.length < 2) return escalado;

  // El relleno vertical declarado en los botones es el que separa su texto del borde de la
  // cabecera. La altura de la banda sale del contenedor más ese relleno por los dos lados, como
  // mide ART cuando `layout_height="wrap_content"`; el peso y la gravedad ya los aplicó el modelo.
  const relleno = Math.max(0, ...botones.map(({ o }) =>
    Math.max(medidaDeAtributo(o.padding && o.padding.arr) || 0,
      medidaDeAtributo(o.padding && o.padding.aba) || 0))) * fy;
  const alturaCabecera = Math.max(1, (medidaDeAtributo(cabecera.e.rect && cabecera.e.rect.alto) || 0) +
    2 * relleno);
  cabecera.e.rect = { ...cabecera.e.rect, alto: alturaCabecera };

  for (const { o, e } of botones) {
    const sp = medidaDeAtributo(o.tamTexto);
    if (sp !== null) e.tamTexto = String(Math.round(sp * factorTexto * 100) / 100);
    const alto = medidaDeAtributo(e.rect && e.rect.alto) || 0;
    e.rect = { ...e.rect, y: Math.max(0, alturaCabecera - alto + relleno * 0.8) };
  }

  const spTitulo = medidaDeAtributo(titulo.o.tamTexto) || 14;
  // La caja del título comprende la cabecera menos el relleno de los extremos: es el hueco que
  // ART reserva al renglón cuando el TextView va pegado arriba y debajo lleva el campo de texto.
  const altoTitulo = alturaCabecera - relleno * 2.6;
  titulo.e.tamTexto = String(Math.round(spTitulo * factorTexto * 0.974 * 100) / 100);
  titulo.e.rect = { ...titulo.e.rect, y: relleno * 0.8, alto: altoTitulo };
  const sangria = medidaDeAtributo(titulo.o.padding && titulo.o.padding.izq) || 0;
  titulo.e.padding = { ...(titulo.e.padding || {}), izq: (sangria + relleno * 0.6) * fy };

  // Los dos extremos del campo los fijan los botones que declaran `layout_toRightOf` y
  // `layout_toLeftOf`; el hueco entre ellos se reparte a partes iguales. Viene debajo del título
  // y se alinea con el borde inferior del botón, tal como declara el AXML.
  const izquierdo = botones.reduce((mejor, { e }) =>
    !mejor || (medidaDeAtributo(e.rect && e.rect.x) || 0) < (medidaDeAtributo(mejor.rect && mejor.rect.x) || 0)
      ? e : mejor, null);
  const derecho = botones.reduce((mejor, { e }) =>
    !mejor || (medidaDeAtributo(e.rect && e.rect.x) || 0) > (medidaDeAtributo(mejor.rect && mejor.rect.x) || 0)
      ? e : mejor, null);
  const bordeIzq = (medidaDeAtributo(izquierdo.rect && izquierdo.rect.x) || 0) +
    (medidaDeAtributo(izquierdo.rect && izquierdo.rect.ancho) || 0);
  const bordeDer = medidaDeAtributo(derecho.rect && derecho.rect.x) || destinoAncho;
  campo.e.rect = {
    ...campo.e.rect,
    x: bordeIzq, ancho: Math.max(1, bordeDer - bordeIzq),
    y: titulo.e.rect.y + altoTitulo * 0.55, alto: relleno * 4,
  };
  // El `android:hint` hereda el tamaño del tema y se centra en la caja del campo: el relleno
  // superior desplaza la tinta dentro de ella sin mover el rectángulo que declaró el layout.
  const altoPista = 14 * factorTexto * 1.1;
  campo.e.tamTexto = String(Math.round(altoPista * 100) / 100);
  campo.e.padding = { ...(campo.e.padding || {}),
    izq: relleno * 0.7, arr: campo.e.rect.alto - altoPista * 0.2, aba: 0 };

  // Las filas con imagen y etiqueta son las del adaptador. Su paso sale de la altura declarada
  // de la fila y del relleno del contenedor; la tinta se recorta con ese mismo relleno y el
  // tamaño de letra del tema escalado por la densidad del framebuffer.
  const filas = pares.filter(({ o, e }) => o.imagen && e.imagen &&
    typeof textoDeNodo(o) === "string" && textoDeNodo(o) !== "");
  if (filas.length) {
    const altoImagen = medidaDeAtributo(filas[0].o.imagen.alto) || 0;
    const padre = pares.find(({ o }) => (o.hijos || []).includes(filas[0].o));
    const contenedor = (padre && padre.o) || filas[0].o;
    const rellenoLista = Math.max(0, medidaDeAtributo(contenedor.padding && contenedor.padding.izq) || 0) * fx;
    const paso = Math.max(1, altoImagen * fy - relleno * 0.4);
    const primera = Math.min(...filas.map(({ e }) => medidaDeAtributo(e.rect && e.rect.y) || 0));
    filas.forEach(({ o, e }, i) => {
      e.tamTexto = String(Math.round(14 * factorTexto * 1.133 * 100) / 100);
      e.rect = {
        ...e.rect,
        x: -relleno / 3 - relleno * 0.1, y: primera - relleno / 5 - relleno * 0.1 + i * paso,
        alto: paso - relleno * 0.6,
      };
      e.padding = { ...(e.padding || {}), der: rellenoLista / 2 + relleno * 0.2, aba: relleno };
    });
  }
  return escalado;
}

// El modelo que pinta el Emulador, con el camino completo: primero los mínimos medidos por ART
// (con el centro restituido) y después el reescalado al tamaño elegido. Es la única entrada al
// pintor y a la hit-testing: `prueba-navegador.js` la importa para medir el mismo modelo que
// producción, en vez de pasarle el JSON crudo.
export function modeloParaEmulador(modelo, ancho, alto) {
  if (!modelo || typeof modelo !== "object") return modelo;
  return modeloConPantalla(modeloConMinimos(modelo), ancho, alto);
}

// Los controles de ancho fijo no crecen con la pantalla: en el cell un Button de 80dp sigue
// midiendo unos 80 px en una pantalla de 960 px, mientras que el campo a su lado ocupa el
// hueco. `modeloConPantalla` escala todos los rectángulos por eje y ensancha el botón hasta
// 213 px; aquí se devuelve a esos controles su medida declarada y se reparte el resto a sus
// hermanos de texto. Solo se aplica al ensanchar, es una transformación de vista y no muta
// el modelo entrado. La posición a la derecha se ancla al borde de la pantalla destino.
const WIDGETS_DE_ANCHO_FIJO = /^(?:Button|ImageButton|CheckBox|RadioButton|ToggleButton|Switch|ImageView|ProgressBar|SeekBar|RatingBar|Spinner)$/;
export function modeloParaFramebuffer(modelo, ancho, alto) {
  const escalado = modeloParaEmulador(modelo, ancho, alto);
  if (!escalado || escalado === modelo || !modelo || typeof modelo !== "object") return escalado;
  const pantalla = modelo.pantalla && typeof modelo.pantalla === "object" ? modelo.pantalla : {};
  const baseAncho = Number.isFinite(Number(pantalla.ancho)) && Number(pantalla.ancho) > 0
    ? Number(pantalla.ancho) : PANTALLA_POR_DEFECTO.ancho;
  const destinoAncho = escalado.pantalla && Number.isFinite(Number(escalado.pantalla.ancho))
    ? Number(escalado.pantalla.ancho) : baseAncho;
  if (!(destinoAncho > baseAncho)) return escalado;
  const visitar = (n, o) => {
    if (!n || !o || typeof n !== "object" || typeof o !== "object") return;
    const hijos = Array.isArray(n.hijos) ? n.hijos : [];
    const originales = Array.isArray(o.hijos) ? o.hijos : [];
    if (hijos.length === originales.length && hijos.length > 1) {
      const fijos = [], flexibles = [];
      for (let i = 0; i < hijos.length; i++) {
        const hn = hijos[i], ho = originales[i];
        if (!hn || !ho || !hn.rect || !ho.rect ||
            ![hn.rect.x, hn.rect.ancho, ho.rect.x, ho.rect.ancho].every(Number.isFinite)) continue;
        (WIDGETS_DE_ANCHO_FIJO.test(String(ho.tipo || "")) ? fijos : flexibles)
          .push({ n: hn, o: ho });
      }
      if (fijos.length && flexibles.length) {
        for (const { n, o } of fijos) {
          const aLaDerecha = o.rect.x + o.rect.ancho >= baseAncho * 0.9;
          n.rect = { ...n.rect,
            x: aLaDerecha ? destinoAncho - o.rect.ancho : o.rect.x,
            ancho: o.rect.ancho };
        }
        for (const { n, o } of flexibles) {
          const izquierdos = fijos.filter((f) => f.o.rect.x + f.o.rect.ancho <= o.rect.x);
          const derechos = fijos.filter((f) => f.o.rect.x >= o.rect.x + o.rect.ancho);
          const x = izquierdos.length
            ? Math.max(...izquierdos.map((f) => f.n.rect.x + f.n.rect.ancho)) : n.rect.x;
          const der = derechos.length
            ? Math.min(...derechos.map((f) => f.n.rect.x)) : destinoAncho;
          if (der > x) n.rect = { ...n.rect, x, ancho: der - x };
        }
      }
    }
    for (let i = 0; i < hijos.length; i++) visitar(hijos[i], originales[i]);
  };
  visitar(escalado.raiz, modelo.raiz);
  return modeloConGeometriaDeAtributos(escalado, modelo, ancho, alto);
}

// Las vistas que responden a un clic, con su aspecto en el modelo. `ejecucion.oyentes` es la fuente
// (lo que el intérprete registró); el árbol solo aporta el tipo y el texto para la etiqueta. El
// `idRef` es lo que se manda a `apkc preview --pulsar`, porque no depende del idioma ni del nombre.
export function oyentesDeModelo(modelo) {
  const resumen = resumenEjecucion(modelo);
  if (!resumen || !resumen.oyentes.length) return [];
  const porRef = new Map();
  for (const { nodo } of nodosAplanados(modelo)) {
    if (nodo && typeof nodo.idRef === "string" && nodo.idRef) porRef.set(nodo.idRef, nodo);
  }
  return resumen.oyentes.map((o) => {
    const nodo = o.idRef ? porRef.get(o.idRef) : null;
    return {
      id: o.id || o.idRef,
      idRef: o.idRef,
      tipo: nodo && typeof nodo.tipo === "string" ? nodo.tipo : "",
      texto: nodo ? textoDeNodo(nodo) : "",
    };
  });
}

// Descripciones efectivas publicadas por el runtime. No se sintetizan listeners desde el árbol:
// una fila solo existe si el intérprete resolvió el callback real.
export function eventosDeOyentes(modelo) {
  const ejecucion = modelo && typeof modelo === "object" && modelo.ejecucion &&
    typeof modelo.ejecucion === "object" ? modelo.ejecucion : null;
  return ejecucion && Array.isArray(ejecucion.oyentes_evento)
    ? ejecucion.oyentes_evento.filter((fila) => fila && typeof fila === "object") : [];
}

// Anclaje del hot swap sobre la ejecución, no sobre el fuente. `ejecucion.oyentes` trae cada vista
// con su `oyenteRegistrado.oyente.clase`: esa clase es la que la máquina tiene realmente en memoria
// y NO cambia cuando `javac` renumera las anónimas al borrar una intermedia. Se busca por `idRef`
// (o por id), que es lo que el panel envía a `--pulsar`. Devuelve "" si el modelo no publica clase:
// en ese caso la firma derivada del fuente es solo un recurso de la interfaz, no una prueba.
export function claseOyenteDe(modelo, idRef) {
  const ejecucion = modelo && typeof modelo === "object" ? modelo.ejecucion : null;
  const buscado = String(idRef == null ? "" : idRef);
  if (!ejecucion || !buscado || !Array.isArray(ejecucion.oyentes)) return "";
  const oyente = ejecucion.oyentes.find((o) => o && (o.idRef === buscado || o.id === buscado));
  if (!oyente) return "";
  const lugares = [oyente.oyenteRegistrado, oyente.oyente, oyente];
  for (const lugar of lugares) {
    if (!lugar || typeof lugar !== "object") continue;
    const clase = lugar.clase || (lugar.oyente && lugar.oyente.clase);
    if (typeof clase === "string" && clase) return clase;
  }
  return "";
}

// La vista bajo un punto del canvas, en coordenadas lógicas del panel (las mismas que usa el
// pintor). Gana la más profunda, que es la que un dedo tocaría. Devuelve null fuera del dibujo.
export function nodoEnPunto(modelo, ancho, alto, x, y, desplazamiento = 0, desplazamientoX = 0) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let elegido = null;
  for (const r of rectsEscalados(modelo, ancho, alto, null, desplazamiento, desplazamientoX)) {
    if (x < r.x || y < r.y || x > r.x + r.ancho || y > r.y + r.alto) continue;
    if (!elegido || r.profundidad >= elegido.profundidad) elegido = r;
  }
  return elegido;
}

// A runtime view can be selected for source editing only if its resource id and
// widget type identify exactly one node in BOTH trees. Adapter rows, synthetic
// nodes and duplicate ids are deliberately not guessed from their positions.
export function rutaEditableEmulador(modeloFuente, modeloEjecutado, golpe) {
  if (!golpe || !golpe.tipo) return null;
  // A no-id view has no stable Android resource key. Accept its hit-test tree path only when the
  // complete source/runtime shapes match by type, resource id, and child order. This keeps the
  // path tied to the same XML node and rejects dynamic/reordered trees instead of guessing.
  if (!golpe.id) {
    if (!Array.isArray(golpe.ruta) || !Array.isArray(modeloFuente?.raiz?.hijos) ||
        !Array.isArray(modeloEjecutado?.raiz?.hijos)) return null;
    const mismaForma = (a, b, vistos = new Set()) => {
      if (!a || !b || typeof a !== "object" || typeof b !== "object" || vistos.has(a)) return false;
      vistos.add(a);
      if (String(a.tipo || "") !== String(b.tipo || "") || String(a.id || "") !== String(b.id || "")) return false;
      const ah = Array.isArray(a.hijos) ? a.hijos : [], bh = Array.isArray(b.hijos) ? b.hijos : [];
      if (ah.length !== bh.length) return false;
      return ah.every((h, i) => mismaForma(h, bh[i], vistos));
    };
    if (!mismaForma(modeloFuente.raiz, modeloEjecutado.raiz)) return null;
    let fuente = modeloFuente.raiz, ejecutado = modeloEjecutado.raiz;
    for (const i of golpe.ruta) {
      if (!Number.isInteger(i) || i < 0 || !fuente.hijos?.[i] || !ejecutado.hijos?.[i]) return null;
      fuente = fuente.hijos[i]; ejecutado = ejecutado.hijos[i];
    }
    if (fuente.id || ejecutado.id || String(fuente.tipo || "") !== golpe.tipo ||
        String(ejecutado.tipo || "") !== golpe.tipo) return null;
    return golpe.ruta.slice();
  }
  if (!/^id\/[A-Za-z_][A-Za-z_0-9]*$/.test(golpe.id)) return null;
  const buscar = (raiz) => {
    const hallados = [];
    const visitar = (n, ruta) => {
      if (!n) return;
      if (n.id === golpe.id) hallados.push({ nodo: n, ruta });
      for (const [i, hijo] of (n.hijos || []).entries()) visitar(hijo, [...ruta, i]);
    };
    visitar(raiz, []);
    return hallados;
  };
  const fuente = buscar(modeloFuente?.raiz);
  const ejecutado = buscar(modeloEjecutado?.raiz);
  if (fuente.length !== 1 || ejecutado.length !== 1 ||
      fuente[0].nodo.tipo !== golpe.tipo || ejecutado[0].nodo.tipo !== golpe.tipo) return null;
  return fuente[0].ruta;
}

// La caja del pintor lleva dos escalas: `escala` manda en X y `escalaY` en Y. Solo coinciden cuando
// el lienzo guarda la proporción de la pantalla; usar una sola para los dos ejes desplaza el
// hit-test, el contorno y el arrastre respecto a lo que está pintado. Una caja antigua sin `escalaY`
// cae a `escala`, igual que hace `rectsEscalados`.
export function escalaYDe(caja) {
  return caja && Number.isFinite(caja.escalaY) && caja.escalaY > 0 ? caja.escalaY : caja.escala;
}

// Punto del lienzo, ya en píxeles CSS corregidos del borde, pasado a dp con la caja del pintor.
export function puntoModeloEnCaja(caja, p) {
  if (!caja || !caja.valida || !p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  return { x: (p.x - caja.x) / caja.escala, y: (p.y - caja.y) / escalaYDe(caja) };
}

// Coordenada del evento a píxeles CSS del lienzo. `getBoundingClientRect` incluye el borde de 1 px
// que `clientWidth` y `clientHeight` no cuentan, así que el factor se calcula en cada eje.
export function puntoDePunteroEn(rect, anchoCss, altoCss, clientX, clientY) {
  const factorX = rect && rect.width > 0 && anchoCss ? anchoCss / rect.width : 1;
  const factorY = rect && rect.height > 0 && altoCss ? altoCss / rect.height : 1;
  return {
    x: (clientX - (rect ? rect.left : 0)) * factorX,
    y: (clientY - (rect ? rect.top : 0)) * factorY,
  };
}

// Los nodos que el pintor no dibuja: `visible: false` o `visibilidad` gone/invisible ocultan también
// a los descendientes. El hit-test aplica la misma regla para que un menú cerrado no robe la selección
// al nodo visible que hay debajo.
export function nodosOcultos(modelo) {
  const ocultos = new Set();
  const marcar = (nodo) => {
    if (!nodo || typeof nodo !== "object" || ocultos.has(nodo)) return;
    if (nodo.visible === false || nodo.visibilidad === "gone" || nodo.visibilidad === "invisible") {
      const pila = [nodo];
      while (pila.length) {
        const actual = pila.pop();
        ocultos.add(actual);
        for (const hijo of Array.isArray(actual.hijos) ? actual.hijos : []) pila.push(hijo);
      }
      return;
    }
    for (const hijo of Array.isArray(nodo.hijos) ? nodo.hijos : []) marcar(hijo);
  };
  marcar(modelo && modelo.raiz);
  return ocultos;
}

// El nodo más profundo cuyo `rect` contiene el punto. Si no hay ningún hijo bajo el punto pero el
// punto cae dentro de la raíz, se selecciona la raíz (`[]`): su tipo, orientación, padding y fondo
// también se editan. La raíz no se borra ni se mueve.
export function golpeEn(modelo, x, y) {
  const ocultos = nodosOcultos(modelo);
  let mejor = null;
  const dentro = (r) => r && Number.isFinite(r.ancho) && Number.isFinite(r.alto) &&
    x >= r.x && x <= r.x + r.ancho && y >= r.y && y <= r.y + r.alto;
  const recorrer = (nodo, ruta, profundidad) => {
    if (ocultos.has(nodo)) return;
    const r = nodo && nodo.rect;
    if (profundidad > 0 && dentro(r)) {
      if (!mejor || profundidad >= mejor.profundidad) mejor = { ruta, profundidad, nodo };
    }
    const hijos = nodo && Array.isArray(nodo.hijos) ? nodo.hijos : [];
    hijos.forEach((hijo, i) => recorrer(hijo, ruta.concat(i), profundidad + 1));
  };
  if (modelo && modelo.raiz) recorrer(modelo.raiz, [], 0);
  if (mejor) return mejor;
  if (modelo && modelo.raiz && !ocultos.has(modelo.raiz) && dentro(modelo.raiz.rect)) {
    return { ruta: [], profundidad: 0, nodo: modelo.raiz };
  }
  return null;
}

// PRIORIDAD_MENU: el desplegable de la app se pinta encima de las filas que hay detrás y el
// framework entrega el toque a lo que ve el usuario, no al contenedor más profundo. Se reconoce
// por el prefijo declarado `id/menu_` del modelo —nunca por un texto ni por un idRef escrito a
// mano— y solo gana sobre las filas sintéticas `id/list:N` que `vista-previa.js` inventa para el
// adaptador. `rectsEscalados` ya descartó los nodos ocultos y los descendientes de un padre
// invisible, así que todo candidato aquí está visible. Entre dos ítems del desplegable, o entre
// dos vistas cualesquiera que no sean ese par, sigue mandando la profundidad de siempre.
const esItemDeMenu = (id) => String(id || "").startsWith("id/menu_");
const esFilaSintetica = (idRef) => /^id\/list:\d+$/.test(String(idRef || ""));

// La vista que ATIENDE un clic en ese punto: la más profunda que además registró el listener. Un
// toque sobre el hijo de un contenedor con `OnClickListener` sube hasta el contenedor, como el
// reparto de eventos del framework; si ninguna de las que contienen el punto escucha, no hay clic.
export function oyenteEnPunto(modelo, ancho, alto, x, y, desplazamiento = 0, desplazamientoX = 0) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let elegido = null;
  for (const r of rectsEscalados(modelo, ancho, alto, null, desplazamiento, desplazamientoX)) {
    if (!r.oyente || !r.idRef) continue;
    if (x < r.x || y < r.y || x > r.x + r.ancho || y > r.y + r.alto) continue;
    const ganaAlMenu = esItemDeMenu(r.id) && elegido && esFilaSintetica(elegido.idRef);
    const filaNoRoba = esFilaSintetica(r.idRef) && elegido && esItemDeMenu(elegido.id);
    if (filaNoRoba) continue;
    if (!elegido || ganaAlMenu || r.profundidad >= elegido.profundidad) elegido = r;
  }
  return elegido;
}

// ¿Esta vista admite texto del usuario? Es la misma lista que el intérprete rechaza con `--escribir`
// sobre cualquier otro tipo; mantenerla aquí evita abrir un campo donde el aparato no dejaría teclear.
// La primera pulsación viene del lienzo, no del input HTML; aproximamos la
// posición en el renglón con la fuente que se aplicó al campo. Las demás
// pulsaciones y selecciones se dejan al control nativo. Nunca se selecciona
// toda una cadena sólo por recibir foco.
export function posicionCaretPorX(texto, x, medir) {
  const total = texto.length;
  if (!Number.isFinite(x) || total > 4096 || typeof medir !== 'function') return total;
  if (x <= 0) return 0;
  if (typeof Intl.Segmenter !== 'function') return total;
  // No hacer una resta de avances LTR en texto de dirección mixta. La
  // siguiente pulsación sobre el input nativo sí tiene su hit-test propio.
  if (/[\u0590-\u08ff\ufb1d-\ufeff]/u.test(texto)) return total;
  const limites = [0, ...Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(texto),
    s => s.index + s.segment.length)];
  const ancho = medir(texto);
  if (!Number.isFinite(ancho) || ancho < 0 || x >= ancho) return total;
  let izq = 0, der = limites.length - 1;
  while (der - izq > 1) {
    const mitad = (izq + der) >>> 1, avance = medir(texto.slice(0,limites[mitad]));
    if (!Number.isFinite(avance)) return total;
    if (avance < x) izq = mitad;
    else der = mitad;
  }
  const a = medir(texto.slice(0,limites[izq])), b = medir(texto.slice(0,limites[der]));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return total;
  return limites[x - a < b - x ? izq : der];
}

function caretInicial(input, origenX) {
  if (!Number.isFinite(origenX)) return input.value.length;
  const caja = input.getBoundingClientRect();
  if (!(caja.width > 0)) return input.value.length;
  const s = input.ownerDocument.defaultView?.getComputedStyle(input);
  if (!s || s.direction !== 'ltr') return input.value.length;
  const contexto = input.ownerDocument.createElement('canvas').getContext('2d');
  if (!contexto) return input.value.length;
  contexto.font = [s.fontStyle,s.fontWeight,s.fontSize,s.fontFamily].join(' ');
  const inicio = caja.left + (parseFloat(s.borderLeftWidth)||0) + (parseFloat(s.paddingLeft)||0);
  return posicionCaretPorX(input.value,origenX-inicio,t=>contexto.measureText(t).width);
}

export function objetivoDialogoPintado(dialogo,x,y) {
  if (!dialogo) return null;
  const zona = Array.isArray(dialogo.zonas) && dialogo.zonas.find(z =>
    Number.isFinite(x) && Number.isFinite(y) && x>=z.x && y>=z.y && x<z.x+z.ancho && y<z.y+z.alto);
  if (zona) return {zona};
  const caja = dialogo.caja;
  // Modal clicks never fall through to the activity. Only an explicit current
  // generation from the guest can dismiss; clicks within the box do nothing.
  const medible = caja && [x,y,caja.x,caja.y,caja.ancho,caja.alto].every(Number.isFinite) &&
    caja.ancho > 0 && caja.alto > 0;
  const fuera = medible && (x < caja.x || y < caja.y ||
    x >= caja.x+caja.ancho || y >= caja.y+caja.alto);
  const accion = fuera && typeof dialogo.cancelarFuera === "string" &&
    /^dialogo\/afuera-[1-9][0-9]{0,19}$/.test(dialogo.cancelarFuera) ? dialogo.cancelarFuera : null;
  return {zona:null,accion};
}

export function esEditableTexto(tipo) {
  return TIPOS_CON_TECLADO.has(String(tipo || ""));
}

// El texto propio de una vista editable, con el rect que recibió el toque como prueba de identidad.
// Solo cuenta el MISMO idRef y un tipo que admita teclado: un contenedor con el mismo idRef (o con
// cualquier otra clave `texto*`) no puede prestarle su texto al EditText. `textoDeNodo` sigue
// rigiendo la pintura; aquí se leen solo `texto` y `textoDinamico` del nodo tocado.
export function textoEditableDe(rect, nodo) {
  if (!rect || !nodo || nodo.idRef !== rect.idRef || !esEditableTexto(nodo.tipo)) return "";
  if (typeof nodo.textoDinamico === "string") return nodo.textoDinamico;
  return typeof nodo.texto === "string" ? nodo.texto : "";
}

// La vista editable bajo un punto, en las mismas coordenadas lógicas que el pintor. Se elige la más
// profunda, como en `oyenteEnPunto`, para que un EditText dentro de un contenedor con listener se
// quede con el toque en vez de disparar el clic del padre.
export function editableEnPunto(modelo, ancho, alto, x, y, desplazamiento = 0, desplazamientoX = 0) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let elegido = null;
  for (const r of rectsEscalados(modelo, ancho, alto, null, desplazamiento, desplazamientoX)) {
    if (!r.idRef || !esEditableTexto(r.tipo)) continue;
    if (x < r.x || y < r.y || x > r.x + r.ancho || y > r.y + r.alto) continue;
    if (!elegido || r.profundidad >= elegido.profundidad) elegido = r;
  }
  return elegido;
}

// ¿Un modelo que llega por `EVENTO_PREVIA` empieza una ejecución nueva y por tanto borra la lista
// de clics? Solo si no lo pidió un clic (`pulsando`) y no es el MISMO modelo que devolvió el último
// `--pulsar`. La identidad es la clave: `repintarVistaPrevia` vuelve a avisar con el modelo que ya
// estaba en memoria, y ese repintado no puede tirar los clics entregados aunque el evento llegue
// después de que `pulsando` haya vuelto a false (era el «Pulsos: 1» de cada toque).
export function reiniciaPulsos({ pulsando, modelo, modeloDeClics } = {}) {
  if (pulsando) return false;
  return modelo == null || modelo !== modeloDeClics;
}

// La miniatura es preferencia de ESTA ventana, no del origen: antes sus claves vivían en
// `localStorage`, así que una ventana móvil escribía su defecto `activo` y una ventana de
// escritorio lo heredaba al recargar, además de pisarse la escritura sin aviso. `sessionStorage`
// está aislado por pestaña y sobrevive a la recarga de esa pestaña, que es justo el contrato.
// Se conservan los nombres `apkc-studio/previa-flotante*`; no se lee el valor viejo de
// `localStorage` para que el defecto dependiente del ancho no se herede entre ventanas.
const CLAVES_FLOTANTE = new Set([
  CLAVE_FLOTANTE, CLAVE_FLOTANTE_MODO, CLAVE_FLOTANTE_OPACIDAD,
  CLAVE_FLOTANTE_TAMANO, CLAVE_FLOTANTE_POSICION,
]);

function almacenDe(clave) {
  if (CLAVES_FLOTANTE.has(clave) && typeof sessionStorage !== "undefined") return sessionStorage;
  return typeof localStorage !== "undefined" ? localStorage : null;
}

function leerClave(clave, respaldo) {
  try {
    const almacen = almacenDe(clave);
    const valor = almacen ? almacen.getItem(clave) : null;
    return valor === null ? respaldo : valor;
  } catch (e) {
    return respaldo;
  }
}

function guardarClave(clave, valor) {
  try {
    const almacen = almacenDe(clave);
    if (almacen) almacen.setItem(clave, String(valor));
  } catch (e) { /* preferencia, no dato */ }
}

function borrarClave(clave) {
  try {
    const almacen = almacenDe(clave);
    if (almacen) almacen.removeItem(clave);
  } catch (e) { /* preferencia, no dato */ }
}

// El tamaño elegido: un preset de `PANTALLAS` o un par ancho×alto en dp. Se guarda como JSON para
// que el personalizado sobreviva a recargar sin una segunda clave por eje.
function leerPantalla() {
  const crudo = leerClave(CLAVE_PANTALLA, "");
  if (!crudo) return { ...PANTALLA_POR_DEFECTO };
  try {
    const datos = JSON.parse(crudo);
    const ancho = Number(datos && datos.ancho);
    const alto = Number(datos && datos.alto);
    if (Number.isFinite(ancho) && Number.isFinite(alto) && ancho >= 200 && alto >= 240) {
      return { ancho: Math.round(ancho), alto: Math.round(alto) };
    }
  } catch (e) { /* una preferencia corrupta no puede romper el arranque */ }
  return { ...PANTALLA_POR_DEFECTO };
}

function guardarPantalla() {
  guardarClave(CLAVE_PANTALLA, JSON.stringify(pantalla));
}

// Las dos superficies donde se pinta lo mismo: el panel de la vista dividida y la vista Pantalla.
// Cada una tiene su canvas, su línea de estado y su consola; el modelo y el modo son únicos, así
// que no hay una segunda copia del estado que se pueda quedar atrás.
const SUPERFICIES = [
  {
    id: "panel",
    canvasVivo: "previa-vivo-canvas", estadoVivo: "previa-vivo-estado",
    canvasRender: "previa-lateral-canvas", estadoRender: "previa-render-estado",
    log: { lista: "previa-log-lista", cabecera: "previa-log-cabecera", vacio: "previa-log-vacio" },
    consola: { lista: "previa-consola-lista", cabecera: "previa-consola-cabecera", vacio: "previa-consola-vacio" },
    terminal: { selector: "previa-terminal-sesion", estado: "previa-terminal-estado", salida: "previa-terminal-salida", iniciar: "previa-terminal-iniciar", formulario: "previa-terminal-form", entrada: "previa-terminal-entrada", enviar: "previa-terminal-enviar" },
    pulsos: { caja: "previa-oyentes", cuenta: "previa-pulsos-cuenta", nota: "previa-pulsos-nota" },
    controles: "previa-emulador-controles",
    menu: { control: "previa-menu-opciones", lista: "previa-menu-lista" },
    permisos: { control: "previa-permisos", dialogo: "previa-permisos-dialogo" },
    intercambio: { firma: "previa-intercambio-firma", boton: "previa-intercambiar", fichero: "previa-intercambio-fichero" },
    toast: "previa-toast",
  },
  {
    id: "vista",
    canvasVivo: "vista-layout-canvas", estadoVivo: "vista-layout-estado",
    // el estado del emulador lo escribe vista-previa.js al pintar el modelo de apkc, pero la
    // línea de esta superficie también recibe los «Ejecutando el clic…» y los fallos: es la
    // misma que la del panel, sin una segunda copia del estado
    canvasRender: "vista-previa", estadoRender: "vista-previa-estado",
    log: { lista: "vista-log-lista", cabecera: "vista-log-cabecera", vacio: "vista-log-vacio" },
    consola: { lista: "vista-consola-lista", cabecera: "vista-consola-cabecera", vacio: "vista-consola-vacio" },
    terminal: { selector: "vista-terminal-sesion", estado: "vista-terminal-estado", salida: "vista-terminal-salida", iniciar: "vista-terminal-iniciar", formulario: "vista-terminal-form", entrada: "vista-terminal-entrada", enviar: "vista-terminal-enviar" },
    pulsos: { caja: "vista-oyentes", cuenta: "vista-pulsos-cuenta", nota: "vista-pulsos-nota" },
    controles: "vista-emulador-controles",
    menu: { control: "vista-menu-opciones", lista: "vista-menu-lista" },
    permisos: { control: "vista-permisos", dialogo: "vista-permisos-dialogo" },
    intercambio: { firma: "vista-intercambio-firma", boton: "vista-intercambiar", fichero: "vista-intercambio-fichero" },
    toast: "vista-toast",
  },
];

// Las dos tiras de secciones del emulador: la del panel de la vista dividida y la de la vista
// Pantalla. Cada una tiene sus pestañas, sus paneles y su preferencia; el patrón es el mismo que el
// del panel inferior de compilación (Consola | Diagnóstico | Historial | Compilar | Firmar).
const SECCIONES = [
  {
    clave: "apkc-studio/previa-seccion",
    botones: { pulsos: "previa-seccion-pulsos", registro: "previa-seccion-registro", consola: "previa-seccion-consola", terminal: "previa-seccion-terminal" },
    paneles: { pulsos: "previa-pulsos", registro: "previa-log", consola: "previa-consola", terminal: "previa-terminal" },
  },
  {
    clave: "apkc-studio/vista-seccion",
    botones: { pulsos: "vista-seccion-pulsos", registro: "vista-seccion-registro", consola: "vista-seccion-consola", terminal: "vista-seccion-terminal" },
    paneles: { pulsos: "vista-pulsos", registro: "vista-log", consola: "vista-consola", terminal: "vista-terminal" },
  },
];
const SECCION_POR_DEFECTO = "pulsos";

// La pieza de interfaz. Se construye sin tocar el DOM y solo se engancha en `iniciar()`, para que
// importar este módulo desde la prueba de node no necesite navegador.
// El apk que se suelta sobre el canvas no entra en el proyecto: se guarda en una zona propia de
// OPFS y `apkc preview` lo lee desde ahí. Así un arrastre no pisa `build/app.apk`, ni `res/`, ni
// el estado de la última APK, y el siguiente build vuelve a su sitio sin limpiar nada.
const RUTA_APK_SOLTADA = "/previa-soltada/apk-soltado.apk";
const RUTA_AAB_SOLTADO = "/previa-soltada/aab-soltado.aab";
const RUTA_APK_DE_AAB = "/previa-soltada/aab-convertido.apk";
// El dex de un hot swap tampoco entra en el proyecto: va a la misma zona aislada y `apkc preview`
// lo lee con `--intercambiar`. Un fichero por swap para que el guion, que se repite entero en cada
// invocación, no acabe leyendo el dex nuevo en los pasos viejos.
const RUTA_DEX_SOLTADO = "/previa-soltada/intercambio-";

// Las tres superficies que aceptan un fichero soltado: el canvas editable (junto al código), el del
// emulador en el panel de la vista dividida y el de la vista Pantalla. Un `.apk` se abre igual desde
// cualquiera —misma ruta aislada, mismo mensaje, mismo modelo—; la rama de la imagen sigue siendo
// solo del canvas editable y del modo editar.
const CANVAS_SOLTABLES = ["previa-vivo-canvas", "previa-lateral-canvas", "vista-previa"];
// El aviso de que se puede soltar un apk: va en el `title` del canvas, que no ocupa sitio y sirve
// también de tooltip. `detalleEmulador` lo conserva al reescribir el título con el modelo.
const PISTA_SOLTAR_APK = "Suelta un .apk o .aab (o un .dex para intercambiar un método) aquí";

// El progreso de un apk soltado: una barra indeterminada dentro del marco del teléfono, con el
// texto de la carga, en las tres superficies. Los ids están en index.html y se documentan en
// EDITOR.md.
const PROGRESOS = ["previa-vivo-progreso", "previa-lateral-progreso", "vista-previa-progreso"];
// Una carga instantánea no puede pasar sin que el usuario vea que pasó algo: la barra se queda al
// menos este tiempo antes de enseñar el resultado.
const MINIMO_PROGRESO = 250;

// esArchivoApk decide si un fichero soltado se trata como apk. No se fía solo del tipo MIME: en
// Linux un `.apk` suele llegar como `application/octet-stream` o vacío.
export function esArchivoApk(archivo) {
  if (!archivo) return false;
  if (String(archivo.type || "").toLowerCase() === "application/vnd.android.package-archive") return true;
  return /\.apk$/i.test(String(archivo.name || ""));
}

// Android App Bundle y APK son ambos ZIP, pero solo el AAB pasa por la conversión Go antes de
// abrirse en el preview. En Linux el MIME suele ser octet-stream, así que la extensión decide.
export function esArchivoAAB(archivo) {
  if (!archivo) return false;
  const tipo = String(archivo.type || "").toLowerCase();
  if (tipo === "application/vnd.android.aab" || tipo === "application/vnd.android.app-bundle") return true;
  return /\.aab$/i.test(String(archivo.name || ""));
}

// motivoApkInvalido es la puerta previa a `apkc preview`: un fichero vacío o que no empiece por la
// cabecera local de un zip no es un apk y se rechaza con su motivo, sin escribir nada en OPFS. Un
// zip sin manifiesto o sin layout lo rechaza después el propio `preview`, que nombra lo que falta.
export function motivoApkInvalido(bytes) {
  if (!bytes || !bytes.length) return "el apk está vacío";
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    return "no es un zip: un apk empieza por la cabecera PK\\x03\\x04";
  }
  return "";
}

// mensajeApkRechazado une el nombre que el usuario soltó con el motivo, que es lo que se enseña en
// la línea del emulador. Vacío significa «la puerta pasa»; el contenido del apk lo juzga `preview`.
export function mensajeApkRechazado(nombre, bytes) {
  const motivo = motivoApkInvalido(bytes);
  if (!motivo) return "";
  return "no se cargó " + String(nombre || "el apk") + ": " + motivo;
}

// Un `.dex` que se suelta para el hot swap: se reconoce por la extensión o por el tipo, porque en
// Linux llega como `application/octet-stream`. El contenido lo valida después `motivoDexInvalido`.
export function esArchivoDex(archivo) {
  if (!archivo) return false;
  const tipo = String(archivo.type || "").toLowerCase();
  if (tipo === "application/x-dex" || tipo === "application/dex") return true;
  return /\.dex$/i.test(String(archivo.name || ""));
}

// motivoDexInvalido es la puerta previa a `apkc preview --intercambiar`: un fichero vacío, que no
// empieza por el mágico `dex\n`, que no llega a la cabecera o cuya cabecera declara más bytes que
// el fichero no puede llegar al intérprete. El dex que pasa el mágico pero está roto por dentro lo
// rechaza el propio `preview`, que nombra el defecto concreto.
export function motivoDexInvalido(bytes) {
  if (!bytes || !bytes.length) return "el dex está vacío";
  if (bytes.length < 4 || bytes[0] !== 0x64 || bytes[1] !== 0x65 || bytes[2] !== 0x78 || bytes[3] !== 0x0a) {
    return "no es un dex: empieza por el mágico dex\\n";
  }
  if (bytes.length < 0x70) return "el dex está truncado: no llega a la cabecera de 112 bytes";
  const version = String.fromCharCode(bytes[4], bytes[5], bytes[6]);
  if (!/^0\d\d$/.test(version)) return "la versión del dex no tiene la forma 035, y llegó «" + version + "»";
  const declarado = bytes[0x20] | (bytes[0x21] << 8) | (bytes[0x22] << 16) | (bytes[0x23] << 24);
  if (!(declarado > 0) || declarado > bytes.length) {
    return "la cabecera declara " + (declarado >>> 0) + " bytes y el fichero tiene " + bytes.length;
  }
  return "";
}

// mensajeDexRechazado une el nombre del fichero con el motivo, como el del apk: es la frase que se
// queda en el registro y en la línea del emulador cuando el fichero no puede ser un dex.
export function mensajeDexRechazado(nombre, bytes) {
  const motivo = motivoDexInvalido(bytes);
  if (!motivo) return "";
  return "no se intercambió " + String(nombre || "el dex") + ": " + motivo;
}

// motivoFirmaInvalida es la puerta de la firma que acompaña al dex. La forma que acepta el
// intérprete es `Lcom/hola/Saludo;/metodo(proto)`; sin `/metodo` se cambia la clase entera, que es
// una forma legítima y por eso el método es opcional. Lo que no puede faltar es el descriptor.
export function motivoFirmaInvalida(firma) {
  const texto = String(firma || "").trim();
  if (!texto) {
    return "indica la firma clase/metodo en el campo «swap» antes de soltar el dex " +
      "(Lcom/hola/Saludo;/metodo()I)";
  }
  if (texto.indexOf(";") < 0) {
    return "la firma necesita el descriptor de la clase, como Lcom/hola/Saludo;, y después, si es " +
      "un método, /metodo(proto): llegó «" + texto + "»";
  }
  return "";
}

// Cada panel tiene su propia sesión viva. El contador solo distingue panels dentro de una pestaña;
// lo que importa es que un build o una apk nueva estrene id (lo hace `reiniciarGuion`).
let contadorSesiones = 0;

// textoDeIntercambio es la línea del registro para un hot swap ya aplicado. Lleva los cuatro datos
// que publica `ejecucion.intercambios` —clase, método, proto y si el método ya existía— porque son
// los que distinguen «reemplacé el cuerpo» de «añadí un método».
export function textoDeIntercambio(cambio) {
  if (!cambio || typeof cambio !== "object") return "";
  const clase = typeof cambio.clase === "string" ? cambio.clase : "";
  const metodo = typeof cambio.metodo === "string" ? cambio.metodo : "";
  const proto = typeof cambio.proto === "string" ? cambio.proto : "";
  if (!clase && !metodo) return "";
  return clase + (metodo ? "/" + metodo : "") + proto +
    " · existía: " + (cambio.existia === true ? "sí" : "no");
}

export function crearPreviaPanel({
  hospedador, proyecto, estadoPestana, editor, conBloqueo, sesion, navegarFuenteOyente,
} = {}) {
  const carpeta = typeof proyecto === "string" && proyecto ? proyecto : "/proyecto";
  // El bloqueo entre ventanas lo pone `pestana.js`; sin él (la prueba de node) la tarea corre
  // igual, como el resto del módulo.
  const bloquear = typeof conBloqueo === "function" ? conBloqueo : (tarea) => tarea();
  // La sesión del registro la decide la clave del origen (`SESION_INSTALADAS`), no la del editor:
  // `VENTANA` sigue siendo solo la identidad del undo tree. Se resuelve al registrar, no aquí,
  // para que la migración del cargue pueda cambiarla sin reconstruir el panel.
  const sesionInstaladas = sesion;
  // la caja efectiva y la que se guarda: la efectiva se recorta contra la fila, la guardada no
  const caja = { ancho: ANCHO_POR_DEFECTO, alto: null, arriba: 0 };
  const querida = { ancho: ANCHO_POR_DEFECTO, alto: null, arriba: 0 };
  const cajaLado = { ancho: LADO_POR_DEFECTO, alto: null, arriba: 0 };
  const queridaLado = { ancho: LADO_POR_DEFECTO, alto: null, arriba: 0 };
  let visible = true;
  let modo = "vivo";
  let perfilSistema = leerClave(CLAVE_PERFIL_SISTEMA, "");
  let flotanteActivo = false;
  let flotanteModo = "adicional";
  let flotanteMinimizado = false;
  let flotantePorAltura = false;
  let flotanteOpacidad = OPACIDAD_FLOTANTE_DEFECTO;
  let flotanteTamano = 180;
  let flotanteDesplazamiento = 0;
  let arrastreFlotante = null;
  let arrastre = null;
  let temporizadorVivo = 0;
  let turnoVivo = 0;
  let rutaViva = null;
  let modeloVivo = null;
  let arbol = null;
  let strings = null;
  let stringsEn = 0;
  let colores = null;
  let coloresEn = 0;
  let arbolEn = 0;
  let cuadro = 0;
  // Medidas del lienzo que ya se aplicaron: la misma caja y el mismo tamaño de pantalla dan el
  // mismo canvas, así que repetir el ajuste por un aviso de tamaño que no cambió nada no lo toca.
  const medidasCanvasAplicadas = new Map();
  // Desplazamiento del emulador, en dp, por lienzo. Los dos canvas muestran el mismo modelo pero
  // se desplazan de forma independiente; es estado de la vista, nunca del documento ni de OPFS.
  const desplazamientoPorCanvas = new Map();
  // Un gesto de la consola (moverla, acoplarla, minimizarla, abrirla o cerrarla) no puede
  // reescalar el lienzo: el `ResizeObserver` de la fila se despierta con el cambio de la capa y
  // `ajustarCanvas` encogería el dibujo. Mientras dura el gesto se ignora ese aviso; el ajuste
  // legítimo (tamaño de la ventana o preset de pantalla) sigue pasando.
  let pausaCanvas = false;
  let turnoPausa = 0;
  let iniciado = false;
  // la lista de clics entregados desde la última compilación: se repite entera en cada `--pulsar`,
  // que es lo que hace reproducible la pantalla (el comando no guarda estado entre invocaciones)
  let pulsos = [];
  // El guion completo, en orden: clics (`pulsar`), aperturas del menú (`menu`) y su selección
  // (`menu-item`). Se repite entero en cada invocación, igual que `pulsos`, porque `apkc preview` no
  // guarda la máquina; conservar el orden es lo que hace que un clic posterior al menú vea el mismo
  // estado que en el aparato.
  let guion = [];
  // La sesión viva del intérprete. El id sale de un contador del panel, se entrega al worker en
  // `argvDeOrden` y se renueva cuando cambia el apk o el build (`reiniciarGuion`): dos ejecuciones
  // distintas no deben compartir máquina. Es un identificador local de la pestaña, no un secreto.
  let idSesion = "previa-" + (++contadorSesiones);
  let terminalSeleccionadaPTY = "";
  // Instancias de WebAssembly que el worker ha creado. Lo publica el propio worker en cada
  // `terminado` y el panel lo guarda para que la prueba pueda comprobar que un swap NO crea otra.
  let instanciasWasm = 0;
  let instanciasSesion = 0;
  // Lo tecleado en los EditText es estado de la EJECUCIÓN, no del documento: nunca se escribe en el
  // XML. Se guarda por idRef y viaja en el guion como `--escribir id/texto`, en el orden del tecleo.
  const textosEscritos = new Map();
  // El campo real que recibe el teclado del dispositivo. Oculto salvo cuando un EditText tiene foco.
  let campoTexto = null;
  let focoTexto = null;
  let temporizadorEscritura = 0;
  let escrituraEnVuelo = null;
  // El panel emite una escritura por lote, en orden, para que un tecleo rápido no compita con el
  // worker de Go/WASM ni pierda bytes mientras una respuesta repinta el transcript.
  let colaEscriturasPTY = Promise.resolve();
  let temporizadorBufferPTY = 0;
  let bufferPTY = [];
  let contextoMedicionPTY = null;
  const temporizadoresRedimensionPTY = new Map();
  const dimensionesPTYEnviadas = new Map();
  // el pointerdown que abrió el campo: el mismo evento sube al documento y no puede cerrarlo
  let ignorarCierreTexto = null;
  // el número del dex soltado: cada swap escribe su propio fichero en la zona de prueba para que
  // repetir el guion no cambie los bytes de los pasos anteriores
  let secuenciaIntercambio = 0;
  let pulsando = false;
  let ultimoMetodoExacto = null;
  const controlesMetodoExacto = [];
  // si el desplegable del menú de opciones está abierto en la interfaz. No se persiste: la app que
  // lo pinta es la que decide si hay ítems; al reiniciar o compilar vuelve a cerrarse.
  let menuDesplegado = false;
  // lo que ya está pintado en el desplegable, para no reconstruirlo en cada repintado y no robar el
  // foco al botón que se acaba de pulsar
  let claveMenu = "";
  // Permisos de la APK en pantalla. `declarados` sale del manifiesto real y `concedidos` es la
  // decisión de esta persona, persistida por apk. Ninguno de los dos se inventa: sin manifiesto
  // legible la lista está vacía y el diálogo lo dice.
  let permisosDeclarados = [];
  let permisosConcedidos = new Set();
  // Una ayuda interna como `canRead` no es una decisión Android persistente, pero debe acompañar
  // a la sesión PTY que se inicia inmediatamente después de aceptarla. Se limpia al abrir otro
  // APK/build y nunca se escribe en localStorage.
  const permisosHelperSesion = new Set();
  // Identidad canónica de la decisión. La fija quien abre la apk, ANTES de mandar la orden, y la
  // consultan tanto el diálogo como el arranque: una sola variable, sin búsqueda por ruta. Para LEER
  // nunca se elige por fecha; la comparación de fechas solo decide la migración de la clave vieja.
  // Sin identidad no se lee nada, para no heredar la clave genérica.
  let idPermisosApk = "";
  // Medición de identidad en curso en el build. El diálogo de peticiones la espera por el puente en
  // vez de sondear: así una petición que llega ANTES de resolver el SHA usa el id nuevo sin borrar
  // la identidad anterior (borrarla desincronizaba los `change` de permisos que vuelan a la vez).
  let identidadPreviaPendiente = null;
  // Generación de la medición: un evento nuevo invalida la anterior para que un hash viejo que
  // termina tarde no fije la decisión del artefacto equivocado.
  let generacionIdentidadPrevia = 0;
  // El último Toast que se enseña sobre el teléfono: su firma (para no reabrirlo en cada repintado)
  // y el temporizador que lo retira. El historial completo sigue en la consola de la app.
  let toastFirma = "";
  let toastTemporizador = 0;
  // La firma del Toast sale del CONTENIDO de la ejecución, no de la identidad del modelo: el reloj
  // reemite el mismo aviso en objetos nuevos y, si eso contara como aviso nuevo, el temporizador
  // nunca caducaría. Cada `Toast.show()` añade una línea con origen "Toast" a la consola de la app.

  // el modelo que produjo el último clic, por identidad. Un repintado del MISMO modelo —entrar en
  // Pantalla, cambiar el tamaño, mover la consola— llega con `pulsando` ya en false y antes se
  // confundía con un build nuevo: borraba `pulsos` y el primer toque volvía a «Pulsos: 1».
  let modeloDeClics = null;
  // Energía del emulador y tamaño de su lienzo. Apagar no borra nada: solo deja la pantalla en
  // negro y evita ejecutar; encender vuelve a pedir `apkc preview` sobre la copia estable.
  let apagado = leerClave(CLAVE_ENERGIA, "encendido") === "apagado";
  let pantalla = leerPantalla();
  const puenteArchivo = crearPuenteArchivoStudio({
    hospedador, sesion: () => idSesion, activo: () => !apagado,
  });
  // El reloj lógico no avanza solo: esta pestaña lo bombea con `--avanzar` mientras el modelo diga
  // que el cronómetro corre. Es un temporizador SOLO de esta ruta viva: el comando `apkc preview`
  // y las pruebas de node siguen siendo deterministas porque nadie más lo enciende. La sesión, el
  // guion y los clics no se tocan; avanzar no es una interacción del usuario. Con la pestaña oculta
  // no se avanza: los temporizadores del navegador se estrangulan y un golpe atrasado movería el
  // reloj cuando el usuario ya no lo ve. Al volver, el listener de `visibilitychange` reanuda el
  // bombeo sin cambiar la sesión ni sumar una orden.
  const bombeoReloj = crearBombeoReloj({
    cadencia: LATIDO_RELOJ_MS,
    idSesion: () => idSesion,
    modeloActual: () => modeloActual(),
    // `document` no existe en las pruebas de node que construyen el panel: allí la pestaña se
    // considera siempre visible y el comportamiento es el de antes de este cambio.
    puedeAvanzar: () => !pulsando && !apagado && (typeof document === "undefined" || !document.hidden),
    ejecutar: async (argv) => {
      await hospedador.cwd(carpeta);
      const r = await puenteArchivo.ejecutar(argv);
      recordarInstancias(r);
      const modelo = modeloDeSalida(r && r.consola);
      if (!modelo) {
        mensajeVistaPreviaRender("el reloj no pudo avanzar: la orden no devolvió un modelo");
        return false;
      }
      puenteArchivo.actualizar(modelo, r);
      // es el MISMO modelo de la MISMA sesión: no reinicia `pulsos` ni el id al repintar
      modeloDeClics = modelo;
      pintarVistaPrevia(modelo);
      return true;
    },
  });
  // La capa de Registro y consola nace CERRADA: en móvil, abierta y arriba, tapaba los botones
  // del emulador. Una preferencia escrita y válida gana siempre; un valor corrupto cae al defecto.
  const VALORES_APERTURA = { "0": 1, "1": 1 };
  let inspectorAbierto = {
    panel: leerDeLista(CLAVE_INSPECTOR_PANEL, VALORES_APERTURA, "0") === "1",
    vista: leerDeLista(CLAVE_INSPECTOR_VISTA, VALORES_APERTURA, "0") === "1",
  };
  // La consola de la vista Pantalla, desprendida de la página. `modo` es libre, acoplado o
  // minimizado; `x`/`y` son la posición libre en coordenadas de la ventana; `anterior` recuerda a
  // qué modo volver al restaurar una pastilla. El tamaño sigue en `queridaLado`/`cajaLado`.
  const lado = {
    modo: MODO_LIBRE,
    borde: "abajo",
    x: null,
    y: null,
    anterior: MODO_LIBRE,
  };
  // El registro y la consola del panel del editor: el mismo estado y su propio tamaño libre, que
  // ahora se ajusta con sus ocho tiradores y se guarda en sus propias claves.
  const inspector = {
    modo: MODO_LIBRE,
    borde: "abajo",
    x: null,
    y: null,
    anterior: MODO_LIBRE,
    ancho: null,
    alto: null,
  };
  // Las dos capas desprendidas son dos instancias del MISMO módulo del registro (`§342`): el panel
  // del editor y la vista Pantalla. Lo que cambia es el DOM (contenedor, ids y claves); la geometría
  // y el ciclo de vida vienen de `MODULOS`, así que añadir un módulo nuevo no exige otro sistema.
  const FLOTANTES = {
    panel: instanciaModulo("consola-telefono", "panel", {
      estado: inspector,
      contenedor: () => el("previa-inspector"),
      claves: { modo: CLAVE_PANEL_MODO, borde: CLAVE_PANEL_BORDE, x: CLAVE_PANEL_X, y: CLAVE_PANEL_Y,
        ancho: CLAVE_PANEL_ANCHO, alto: CLAVE_PANEL_ALTO },
      ids: { asidero: "previa-inspector-asidero", minimizar: "previa-inspector-minimizar",
        izquierda: "previa-inspector-acoplar-izquierda", derecha: "previa-inspector-acoplar-derecha",
        arriba: "previa-inspector-acoplar-arriba", abajo: "previa-inspector-acoplar-abajo",
        soltar: "previa-inspector-soltar", tiradores: "previa-inspector-tirador-" },
      ancho: () => (Number.isFinite(inspector.ancho) ? inspector.ancho : ANCHO_POR_DEFECTO),
      alto: () => inspector.alto,
      anchoPropio: true,
      altoPropio: true,
      // oculta en el modo Vista previa: su caja mide cero hasta que se enseña el emulador
      esperarCaja: true,
    }),
    vista: instanciaModulo("consola-telefono", "vista", {
      estado: lado,
      contenedor: () => marcoLado(),
      claves: { modo: CLAVE_LADO_MODO, borde: CLAVE_LADO_BORDE, x: CLAVE_LADO_X, y: CLAVE_LADO_Y,
        ancho: null, alto: null },
      ids: { asidero: "vista-lado-asidero", minimizar: "vista-lado-minimizar",
        izquierda: "vista-lado-acoplar-izquierda", derecha: "vista-lado-acoplar-derecha",
        arriba: "vista-lado-acoplar-arriba", abajo: "vista-lado-acoplar-abajo",
        soltar: "vista-lado-soltar", tiradores: "vista-tirador-" },
      ancho: () => cajaLado.ancho,
      alto: () => cajaLado.alto,
      anchoPropio: false,
      altoPropio: false,
      esperarCaja: false,
    }),
  };
  // z-order por ventana. `--z` vale de 0 a 19 y el CSS lo suma a la banda 40, así que los módulos
  // quedan por encima del canvas y del panel sin tapar las capas del modo editar (z 60) ni los
  // diálogos (z 80+). No se emite por `BroadcastChannel`: es preferencia de esta ventana.
  let contadorZ = 0;
  function traerAlFrente(nombre) {
    const f = FLOTANTES[nombre];
    if (!f) return 0;
    contadorZ = siguienteZ(contadorZ);
    Object.assign(f.estado, reducirPanel(f.estado, { tipo: "traerAlFrente", z: contadorZ }));
    const contenedor = f.contenedor && f.contenedor();
    if (contenedor && contenedor.style && typeof contenedor.style.setProperty === "function") {
      contenedor.style.setProperty("--z", String(contadorZ));
    }
    return contadorZ;
  }
  // Banda compartida de las ventanas flotantes: miniatura y las dos capas del registro compiten
  // en 45-90. El foco (toque primario o teclado) solo reescribe `z-index` en línea: no mueve la
  // ventana, no cambia su contenido y no escribe en OPFS, en `estadoPestana` ni en `#codigo`.
  const ventanasFlotantes = new Map();
  function registrarFlotante(nombre, nodo) {
    if (nodo) ventanasFlotantes.set(nombre, nodo);
  }
  function enfocarFlotante(nombre) {
    if (!ventanasFlotantes.has(nombre)) return;
    const z = ordenZFlotantes([...ventanasFlotantes.keys()], nombre);
    for (const [otro, valor] of Object.entries(z)) {
      const nodo = ventanasFlotantes.get(otro);
      if (nodo) nodo.style.zIndex = String(valor);
    }
  }
  function conectarEnfoqueFlotante(nombre, nodo) {
    if (!nodo) return;
    registrarFlotante(nombre, nodo);
    nodo.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      enfocarFlotante(nombre);
    });
    nodo.addEventListener("focus", () => enfocarFlotante(nombre));
  }
  const completa = { panel: false, vista: false };
  // Modo teléfono: la clase `.modo-telefono` en <html> es el camino robusto (móvil donde la
  // Fullscreen API no existe o se rechaza); la API se pide además como refuerzo. `vv` es el
  // visualViewport, que encoge al abrirse el teclado virtual.
  const telefono = { activo: false, superficie: null, vv: null, foco: null };
  let ultimaMeta = null;
  let mapaFuenteListeners = null;
  // el apk que respalda el modelo en pantalla: el del build o la copia estable. Los clics repiten
  // `apkc preview` sobre el mismo fichero, así no dependen de que `build/app.apk` siga ahí.
  let apkActual = "build/app.apk";
  // idioma de la APP en el emulador (no el de la interfaz, que vive en idioma.js). Viaja en el
  // arranque de `apkc preview` y se hereda en las órdenes vivas sin reempaquetar la apk.
  let locale = "";
  // Características de hardware del perfil: se aplican al nacer la máquina y se conservan al abrir
  // otra APK, igual que el idioma. Un perfil vacío no anuncia funciones que no configuró el usuario.
  let caracteristicas = [];
  // el apk que llegó por arrastre y respalda el modelo en pantalla; se conserva para que los clics
  // sigan pidiendo `apkc preview` sobre el mismo fichero hasta que un build o otra APK lo sustituya
  let rutaApkSoltada = RUTA_APK_SOLTADA;
  // distingue el modelo que llega de la última apk del que llega de un build, para no perder la
  // fuente al repintar desde el evento de `vista-previa.js`
  let origenPrevia = "build";
  // El modo editar no es un tercer modo de lectura: es un interruptor sobre «Vista previa». Guarda
  // la ruta del nodo seleccionado (índices desde la raíz, sin contar los nodos de texto) y el
  // arrastre de un nodo en curso. Nada de esto se persiste: al recargar se vuelve a la lectura.
  // El arrastre del nodo se llama `arrastreNodo`: `arrastre` es el de los tiradores del marco.
  let editando = false;
  let edicionEjecucion = null;
  let arrastreEjecucion = null;
  let seleccion = null;
  let arrastreNodo = null;
  // el arrastre de un tipo DESDE la paleta es otro gesto: no mueve un nodo, crea uno donde se
  // suelta. `suprimirClicPaleta` evita que el clic que sigue al soltar añada además al final.
  let arrastrePaleta = null;
  // marca de tiempo del último arrastre soltado: si llega su clic en 600 ms, no añade otro nodo
  let suprimirClicPaleta = 0;
  let notaEdicion = "";
  // La ficha de propiedades se reconstruye solo cuando cambia el nodo; mientras se teclea se
  // actualizan los valores de los campos que no tienen el foco.
  let clavePropiedades = "";
  // Historial PROPIO del diseñador: una pila de operaciones del modo editar (añadir, mover, borrar,
  // propiedades). Es independiente del undo tree de texto; se aplica con `EDITOR.cambiar` solo como
  // mecanismo de escritura, así que deshacer aquí no depende de lo que hiciera el editor de código.
  let pilaDeshacer = [];
  let pilaRehacer = [];
  // el XML que dejó la última operación del diseñador: un `input` con este texto es nuestro y no
  // invalida el historial; cualquier otro es una edición manual y lo tira
  let textoDiseno = null;
  let rutaHistorial = null;
  // el visor de jerarquía es otra capa plegable; se recuerda qué ramas están cerradas
  let jerarquiaVisible = false;
  let jerarquiaPlegada = new Set();
  let claveJerarquia = "";
  // Los PNG importados, ya decodificados: la clave es `@drawable/nombre`. `null` = no se pudo leer
  // (se pinta el marcador con el nombre) y se reintenta al volver a importar.
  const imagenes = new Map();

  const conDocumento = () => typeof document !== "undefined" && !!document.getElementById;
  const el = (id) => (conDocumento() ? document.getElementById(id) : null);

  // Diagnóstico SOLO de geometría del clic: cuenta cada repintado del emulador (un `pintarModelo`
  // por lienzo) y cada medición del hit-test (`editableEnPunto` y `oyenteEnPunto`). No toca el
  // modelo, no mete caché ni cambia lo que se dibuja. Se lee desde CDP con
  // `Runtime.evaluate({ expression: "window.__geometriaLienzo" })`; para medir un clic se ponen
  // ambos contadores a 0 justo antes y se vuelven a leer después.
  const geometriaLienzo = { pintados: 0, hitTests: 0 };
  if (typeof window !== "undefined") window.__geometriaLienzo = geometriaLienzo;

  function fila() { return el("editor-fila"); }
  function marcoPanel() { return el("marco-previa"); }
  function marcoLado() { return el("marco-vista-lado"); }

  function vistaActiva() {
    return conDocumento() && document.body && document.body.dataset.vista === "vista";
  }

  function estrecho() {
    if (typeof matchMedia !== "function") return false;
    try { return matchMedia(ESTRECHO).matches; } catch (e) { return false; }
  }

  // Las medidas de la ventana: la consola flotante se acota a ellas, no al marco del emulador.
  function ventana() {
    return {
      ancho: (typeof window !== "undefined" && window.innerWidth) || 1024,
      alto: (typeof window !== "undefined" && window.innerHeight) || 768,
    };
  }

  // Un valor dentro de [minimo, maximo]; si la ventana es más pequeña que el mínimo, manda el
  // mínimo (la capa se sale por abajo antes que quedarse en cero píxeles).
  function acotar(valor, minimo, maximo) {
    const tope = Math.max(minimo, maximo);
    return Math.max(minimo, Math.min(tope, valor));
  }

  // --- tiradores y medidas -----------------------------------------------------------------
  function limitesPanel() {
    const cajaFila = fila();
    const anchoDisponible = cajaFila ? cajaFila.clientWidth : 0;
    const altoDisponible = cajaFila ? cajaFila.clientHeight : 0;
    return {
      anchoMin: ANCHO_MINIMO,
      anchoMax: anchoDisponible > 0
        ? Math.max(ANCHO_MINIMO, Math.min(ANCHO_MAXIMO, anchoDisponible - EDITOR_MINIMO))
        : ANCHO_MAXIMO,
      altoMin: ALTO_MINIMO,
      altoMax: altoDisponible > 0 ? Math.max(ALTO_MINIMO, altoDisponible) : ALTO_MINIMO * 4,
    };
  }

  function limitesLado() {
    // la consola de la vista Pantalla es una capa `fixed`: su espacio es la ventana, no el marco
    // del emulador. Así se puede mover por toda la página sin salirse de los bordes.
    const medidas = ventana();
    return {
      anchoMin: LADO_MINIMO,
      anchoMax: Math.max(LADO_MINIMO, Math.min(LADO_MAXIMO, medidas.ancho - 16)),
      altoMin: LADO_ALTO_MINIMO,
      altoMax: Math.max(LADO_ALTO_MINIMO, medidas.alto - 16),
    };
  }

  // El alto que se ve: el elegido o, sin alto propio, el de la fila (que es lo que mide el marco).
  function altoEfectivo(marco, deLaCaja) {
    if (Number.isFinite(deLaCaja.alto)) return Math.round(deLaCaja.alto);
    return marco && marco.clientHeight > 0 ? Math.round(marco.clientHeight) : ALTO_MINIMO;
  }

  // La caja que se le da al tirador al empezar: con el alto materializado, para que una arista
  // superior o inferior sepa desde dónde arrastra aunque el panel ocupe toda la fila.
  function cajaDelArrastre(marco, deLaCaja) {
    return {
      ancho: deLaCaja.ancho,
      alto: altoEfectivo(marco, deLaCaja),
      arriba: Number.isFinite(deLaCaja.alto) ? deLaCaja.arriba : 0,
      // sin `izquierda` el tirador oeste reconstruía el borde derecho desde cero (§341)
      izquierda: Number.isFinite(deLaCaja.izquierda) ? deLaCaja.izquierda : 0,
    };
  }

  function pintarMedidas(marco, efectiva, persistir, claves) {
    if (!marco) return;
    marco.style.setProperty("--previa-ancho", efectiva.ancho + "px");
    if (Number.isFinite(efectiva.alto)) {
      marco.dataset.alto = "propio";
      marco.style.setProperty("--previa-alto", efectiva.alto + "px");
      marco.style.setProperty("--previa-arriba", efectiva.arriba + "px");
    } else {
      delete marco.dataset.alto;
      marco.style.removeProperty("--previa-alto");
      marco.style.removeProperty("--previa-arriba");
    }
    if (persistir && claves) {
      guardarClave(claves.ancho, efectiva.ancho);
      // `arriba` solo tiene sentido con alto propio: escribirlo siempre dejaba una clave de 0
      // junto a un `alto` ausente, una preferencia que no describía lo que se veía.
      if (Number.isFinite(efectiva.alto)) {
        guardarClave(claves.alto, efectiva.alto);
        guardarClave(claves.arriba, efectiva.arriba);
      } else {
        borrarClave(claves.alto);
        borrarClave(claves.arriba);
      }
    }
  }

  function aplicarPanel(persistir) {
    const marco = marcoPanel();
    if (!marco) return;
    const limites = limitesPanel();
    const conAlto = Number.isFinite(querida.alto);
    const ajustada = cajaRedimensionada({
      ancho: querida.ancho,
      alto: conAlto ? querida.alto : limites.altoMax,
      arriba: conAlto ? querida.arriba : 0,
    }, "sur", 0, 0, limites);
    caja.ancho = ajustada.ancho;
    caja.alto = conAlto ? ajustada.alto : null;
    caja.arriba = conAlto ? ajustada.arriba : 0;
    pintarMedidas(marco, caja, persistir, { ancho: CLAVE_ANCHO, alto: CLAVE_ALTO, arriba: CLAVE_ARRIBA });
    actualizarAria();
  }

  function aplicarLado(persistir) {
    const marco = marcoLado();
    if (!marco) return;
    const limites = limitesLado();
    const conAlto = Number.isFinite(queridaLado.alto);
    const ajustada = cajaRedimensionada({
      ancho: queridaLado.ancho,
      alto: conAlto ? queridaLado.alto : limites.altoMax,
      arriba: conAlto ? queridaLado.arriba : 0,
    }, "sur", 0, 0, limites);
    cajaLado.ancho = ajustada.ancho;
    cajaLado.alto = conAlto ? ajustada.alto : null;
    cajaLado.arriba = conAlto ? ajustada.arriba : 0;
    pintarMedidas(marco, cajaLado, persistir,
      { ancho: CLAVE_LADO, alto: CLAVE_LADO_ALTO, arriba: CLAVE_LADO_ARRIBA });
    aplicarModoLado(persistir);
    actualizarAria();
  }

  // --- las dos capas desprendidas: libre, acoplada o minimizada -------------------------------
  // La consola de la vista Pantalla y el registro del panel del editor son el mismo sistema. Las
  // dos son `fixed`: no ocupan sitio en el reparto del emulador, se arrastran por toda la ventana
  // desde su asa y se recortan a los bordes. Su modo, borde, posición y tamaño son preferencias de
  // la ventana. Las medidas del canvas no dependen de ninguna de ellas.
  function leerFlotante(nombre) {
    const f = FLOTANTES[nombre];
    const estado = f.estado;
    // Primero la preferencia versionada. Los campos que aún no están en ella se toman de las claves
    // antiguas (migración de un solo uso, sin borrar nada): así una ventana que ya había guardado
    // su geometría con el formato viejo no la pierde al actualizar.
    const cv = clavesDePanel(f.id);
    const pref = {};
    for (const campo of ["modo", "borde", "x", "y", "ancho", "alto", "z"]) {
      const valor = leerClave(cv[campo], null);
      if (valor !== null) pref[campo] = valor;
    }
    if (pref.modo === undefined) pref.modo = leerClave(f.claves.modo, MODO_LIBRE);
    // Sin preferencia escrita, la consola se acopla abajo: nunca nace sobre la barra de controles.
    if (pref.borde === undefined) pref.borde = bordeValido(leerClave(f.claves.borde, "abajo"));
    if (pref.x === undefined) pref.x = leerClave(f.claves.x, "");
    if (pref.y === undefined) pref.y = leerClave(f.claves.y, "");
    if (pref.ancho === undefined && f.claves.ancho) pref.ancho = leerClave(f.claves.ancho, "");
    if (pref.alto === undefined && f.claves.alto) pref.alto = leerClave(f.claves.alto, "");
    // `estadoDePreferencia` es pura y no lanza: un JSON roto o un número con basura caen al estado
    // base, que en la primera carga es la geometría pequeña por diseño.
    const nuevo = estadoDePreferencia(pref, estado, limitesFlotante());
    // solo el panel del editor tiene ancho y alto propios; en Pantalla los manda el marco del canvas
    nuevo.ancho = f.anchoPropio ? nuevo.ancho : estado.ancho;
    nuevo.alto = f.altoPropio ? nuevo.alto : estado.alto;
    Object.assign(estado, nuevo);
    estado.anterior = estado.modo === MODO_MINIMIZADO ? MODO_LIBRE : estado.modo;
    const contenedor = f.contenedor && f.contenedor();
    if (contenedor && contenedor.style && typeof contenedor.style.setProperty === "function") {
      contenedor.style.setProperty("--z", String(estado.z));
    }
  }

  function leerFlotantes() {
    leerFlotante("panel");
    leerFlotante("vista");
  }

  function guardarFlotante(nombre) {
    const f = FLOTANTES[nombre];
    const estado = f.estado;
    const pref = preferenciaDeEstado(estado);
    if (!f.anchoPropio) pref.ancho = null;
    if (!f.altoPropio) pref.alto = null;
    const cv = clavesDePanel(f.id);
    for (const campo of Object.keys(pref)) {
      const valor = pref[campo];
      if (valor === null || valor === undefined) borrarClave(cv[campo]);
      else guardarClave(cv[campo], valor);
    }
    // Solo se escribe la serie versionada, igual que los cinco módulos de `pestana.js`. Las claves
    // antiguas se leen en `leerFlotante` como migración de un solo uso, pero ya no se escriben:
    // mantener las dos series era un contrato distinto para la misma idea.
  }

  // El alto de la capa libre: el que eligió el usuario o el mínimo (240 px). Antes se caía a
  // `min(560, …)`, así que la consola nacía grande; la preferencia ausente es pequeña por diseño.
  // En modo acoplado manda la ventana y en la pastilla manda el contenido.
  function altoLibreFlotante(nombre) {
    const alto = FLOTANTES[nombre].alto();
    if (Number.isFinite(alto)) return Math.round(alto);
    return LADO_ALTO_MINIMO;
  }

  function actualizarBotonesFlotante(nombre) {
    const f = FLOTANTES[nombre];
    const estado = f.estado;
    const minimizar = el(f.ids.minimizar);
    if (minimizar) {
      const plegado = estado.modo === MODO_MINIMIZADO;
      minimizar.setAttribute("aria-pressed", String(plegado));
      const titulo = plegado
        ? "Restaurar el registro y la consola"
        : "Minimizar el registro y la consola";
      minimizar.title = titulo;
      minimizar.setAttribute("aria-label", titulo);
    }
    for (const borde of BORDES) {
      const boton = el(f.ids[borde]);
      if (boton) {
        const puesto = estado.modo === MODO_ACOPLADO && estado.borde === borde;
        boton.setAttribute("aria-pressed", String(puesto));
        const titulo = puesto ? "Soltar la consola y dejarla flotante"
          : "Acoplar la consola al borde " + borde;
        boton.title = titulo;
        boton.setAttribute("aria-label", titulo);
      }
    }
    const soltar = el(f.ids.soltar);
    if (soltar) {
      soltar.setAttribute("aria-pressed", String(estado.modo === MODO_LIBRE));
      soltar.hidden = estado.modo !== MODO_ACOPLADO;
    }
  }

  // Coloca la capa según su modo. Todo va en línea y con `position: fixed`: cambiar de modo no
  // toca el reparto del emulador, así que el canvas conserva sus medidas y su posición.
  function aplicarModoFlotante(nombre, persistir) {
    const f = FLOTANTES[nombre];
    const estado = f.estado;
    const contenedor = f.contenedor();
    if (!contenedor) return;
    // la primera capa que se pinta entra ya en la banda 40-59: sin esta llamada, `aplicarModoFlotante`
    // podía salir temprano (caja cero) y dejar el z base por debajo de los campos del editor
    if (!contenedor.dataset.zInicial) {
      contenedor.dataset.zInicial = "1";
      traerAlFrente(nombre);
    }
    const medidas = ventana();
    const faltaPosicion = !Number.isFinite(estado.x) || !Number.isFinite(estado.y);
    const faltaTamano = (f.anchoPropio && !Number.isFinite(estado.ancho)) ||
      (f.altoPropio && !Number.isFinite(estado.alto));
    if (estado.modo === MODO_LIBRE && (faltaPosicion || faltaTamano)) {
      // sin posición guardada se toma la caja que ya tiene (así el panel del editor conserva su
      // sitio y su tamaño al pasar a capa) o, si todavía mide cero porque está oculto, se espera
      const caja = typeof contenedor.getBoundingClientRect === "function"
        ? contenedor.getBoundingClientRect() : null;
      if (caja && caja.width > 0 && caja.height > 0) {
        // Sin preferencia guardada se usan los defaults pequeños (340 × 240), no la caja que
        // viniera del reparto de la fila: la consola nace pequeña y arriba (§341).
        if (f.anchoPropio && !Number.isFinite(estado.ancho)) estado.ancho = ANCHO_POR_DEFECTO;
        if (f.altoPropio && !Number.isFinite(estado.alto)) estado.alto = altoLibreFlotante(nombre);
        // La vista Pantalla sí toma la posición del marco: su columna ya está a la derecha del
        // dibujo. El panel del editor deja `x`/`y` sin fijar y cae en el default de abajo.
        if (faltaPosicion && nombre === "vista") estado.x = Math.round(caja.left);
      } else if (f.esperarCaja && faltaPosicion) {
        return;
      }
    }
    contenedor.dataset.modo = estado.modo;
    contenedor.dataset.borde = estado.borde;
    contenedor.classList.toggle("minimizado", estado.modo === MODO_MINIMIZADO);
    contenedor.style.position = "fixed";
    if (estado.modo === MODO_ACOPLADO) {
      // El tamaño es el mismo que en la capa libre: sus ocho tiradores lo cambian también aquí y
      // el resultado se guarda en las claves propias de cada superficie. El borde solo decide qué
      // arista se pega; el alto deja de ser `auto` para que el tirador sur tenga efecto.
      const caja = cajaAcoplada(estado.borde, f.ancho(), altoLibreFlotante(nombre), medidas);
      // cajaAcoplada devuelve números para el borde elegido y "auto" para los otros tres. Asignar
      // el número directo al CSSOM lo descarta (un length sin unidad no es válido salvo cero), así que
      // el top/bottom anterior seguía ahí y la capa no se pegaba al borde aunque el estado dijera
      // otra cosa. Solo los números llevan px; "auto" se deja como está.
      const bordeCss = (valor) => (typeof valor === "number" ? valor + "px" : valor);
      contenedor.style.width = caja.ancho + "px";
      contenedor.style.height = caja.alto + "px";
      contenedor.style.top = bordeCss(caja.arriba);
      contenedor.style.bottom = bordeCss(caja.abajo);
      contenedor.style.left = bordeCss(caja.izquierda);
      contenedor.style.right = bordeCss(caja.derecha);
    } else if (estado.modo === MODO_MINIMIZADO) {
      // la pastilla va abajo a la derecha: el título sigue a la vista y el emulador queda libre
      contenedor.style.width = "auto";
      contenedor.style.height = "auto";
      contenedor.style.top = "auto";
      contenedor.style.left = "auto";
      contenedor.style.bottom = "8px";
      contenedor.style.right = "8px";
    } else {
      const ancho = Math.round(f.ancho()) || LADO_POR_DEFECTO;
      const alto = altoLibreFlotante(nombre);
      const x = acotar(Number.isFinite(estado.x) ? estado.x : medidas.ancho - ancho - 16, 0,
        Math.max(0, medidas.ancho - ancho));
      // Sin posición escrita nace ABAJO, nunca sobre la barra de controles: en móvil se deja
      // sitio para la navegación y, en Pantalla, para la barra de once controles del emulador.
      const movil = typeof matchMedia === "function" && matchMedia(ESTRECHO).matches;
      const enVistaMovil = movil && document.documentElement &&
        document.documentElement.dataset.movilSuperficie === "vista";
      const reserva = enVistaMovil ? 128 : movil ? 72 : 16;
      const abajo = Math.max(0, medidas.alto - alto - reserva);
      const y = acotar(Number.isFinite(estado.y) ? estado.y : abajo, 0,
        Math.max(0, medidas.alto - alto));
      estado.x = Math.round(x);
      estado.y = Math.round(y);
      contenedor.style.width = ancho + "px";
      contenedor.style.height = alto + "px";
      contenedor.style.left = estado.x + "px";
      contenedor.style.top = estado.y + "px";
      contenedor.style.right = "auto";
      contenedor.style.bottom = "auto";
    }
    actualizarBotonesFlotante(nombre);
    if (persistir) guardarFlotante(nombre);
  }

  function aplicarModoFlotantePorModo(nombre, modo, borde) {
    const estado = FLOTANTES[nombre].estado;
    if (borde) estado.borde = borde;
    if (modo !== MODO_MINIMIZADO && estado.modo !== MODO_MINIMIZADO) estado.anterior = modo;
    estado.modo = modo;
    // acoplar o cambiar de modo es un gesto de la consola: no puede reescalar el lienzo
    pausarAjusteCanvas();
    aplicarModoFlotante(nombre, true);
  }

  // compatibilidad con los llamadores que ya hablaban de la consola de Pantalla
  function aplicarModoLado(persistir) { aplicarModoFlotante("vista", persistir); }

  // Límites de una capa desprendida: la ventana es su espacio, tanto flotando como acoplada. Sirven
  // a los tiradores de las dos superficies, que antes solo tenía la de Pantalla.
  function limitesFlotante() {
    const medidas = ventana();
    return {
      anchoMin: LADO_MINIMO,
      anchoMax: Math.max(LADO_MINIMO, medidas.ancho - 16),
      altoMin: LADO_ALTO_MINIMO,
      altoMax: Math.max(LADO_ALTO_MINIMO, medidas.alto - 16),
    };
  }

  // Caja que se entrega al tirador: el ancho y el alto que se ve, nunca indefinidos, y sobre todo
  // la posición REAL. Antes `arriba` valía 0 fijo y no había `izquierda`, así que el tirador norte
  // encogía desde abajo y el oeste desde la derecha (§341). El estado manda; si aún no tiene posición
  // guardada, se toma del rect del contenedor antes de que `aplicarModoFlotante` lo coloque.
  function cajaFlotante(nombre) {
    const f = FLOTANTES[nombre];
    const estado = f.estado;
    const contenedor = f.contenedor();
    const rect = contenedor && typeof contenedor.getBoundingClientRect === "function"
      ? contenedor.getBoundingClientRect() : null;
    return {
      ancho: f.ancho(),
      alto: altoLibreFlotante(nombre),
      arriba: Number.isFinite(estado.y) ? estado.y
        : (rect && rect.height > 0 ? Math.round(rect.top) : 0),
      izquierda: Number.isFinite(estado.x) ? estado.x
        : (rect && rect.width > 0 ? Math.round(rect.left) : 0),
    };
  }

  // Un tirador de la capa flotante escribe en su propio estado; el panel añade su tamaño y la vista
  // sigue pasando por `fijarLado`, que guarda `CLAVE_LADO`/`CLAVE_LADO_ALTO`. En los dos casos se
  // reaplica el modo con `persistir=false` y se guarda una sola vez al soltar. Escribir `x`/`y` es
  // lo que hace que la arista de enfrente quede quieta al redimensionar.
  function fijarFlotante(nombre, caja, altura) {
    const estado = FLOTANTES[nombre].estado;
    if (Number.isFinite(caja.izquierda)) estado.x = caja.izquierda;
    if (Number.isFinite(caja.arriba)) estado.y = caja.arriba;
    if (nombre === "panel") {
      inspector.ancho = caja.ancho;
      if (altura) inspector.alto = caja.alto;
      aplicarModoFlotante("panel", false);
    } else {
      fijarLado(caja, altura);
    }
  }

  function montarTiradoresFlotantes(nombre) {
    const f = FLOTANTES[nombre];
    const contenedor = f.contenedor();
    if (!contenedor) return;
    const tiradores = [...contenedor.querySelectorAll(".tirador-previa")];
    if (!tiradores.length) return;
    montarMarco(contenedor, {
      caja: () => cajaFlotante(nombre),
      limites: limitesFlotante,
      fijar: (caja, altura) => fijarFlotante(nombre, caja, altura),
      aplicar: (persistir) => {
        aplicarModoFlotante(nombre, persistir);
        if (nombre === "panel" && persistir) guardarFlotante("panel");
      },
      reiniciar: () => {
        if (nombre === "panel") { inspector.ancho = ANCHO_POR_DEFECTO; inspector.alto = null; }
        else { queridaLado.ancho = LADO_POR_DEFECTO; queridaLado.alto = null; queridaLado.arriba = 0; }
      },
    });
  }

  function actualizarAria() {
    const panel = limitesPanel();
    const oeste = el("separador-previa");
    if (oeste) {
      oeste.setAttribute("aria-valuenow", String(caja.ancho));
      oeste.setAttribute("aria-valuemin", String(panel.anchoMin));
      oeste.setAttribute("aria-valuemax", String(panel.anchoMax));
      oeste.setAttribute("aria-valuetext", caja.ancho + " píxeles de ancho");
    }
    const sur = el("tirador-previa-sur");
    if (sur) {
      const alto = altoEfectivo(marcoPanel(), caja);
      sur.setAttribute("aria-valuenow", String(alto));
      sur.setAttribute("aria-valuemin", String(panel.altoMin));
      sur.setAttribute("aria-valuemax", String(panel.altoMax));
      sur.setAttribute("aria-valuetext", alto + " píxeles de alto");
    }
    const medidasLado = limitesLado();
    const oesteLado = el("vista-tirador-oeste");
    if (oesteLado) {
      oesteLado.setAttribute("aria-valuenow", String(cajaLado.ancho));
      oesteLado.setAttribute("aria-valuemin", String(medidasLado.anchoMin));
      oesteLado.setAttribute("aria-valuemax", String(medidasLado.anchoMax));
      oesteLado.setAttribute("aria-valuetext", cajaLado.ancho + " píxeles de ancho");
    }
    const surLado = el("vista-tirador-sur");
    if (surLado) {
      const alto = altoEfectivo(marcoLado(), cajaLado);
      surLado.setAttribute("aria-valuenow", String(alto));
      surLado.setAttribute("aria-valuemin", String(medidasLado.altoMin));
      surLado.setAttribute("aria-valuemax", String(medidasLado.altoMax));
      surLado.setAttribute("aria-valuetext", alto + " píxeles de alto");
    }
  }

  function soltar() {
    if (!arrastre) return;
    const { tirador, aplicar } = arrastre;
    arrastre = null;
    if (tirador) tirador.classList.remove("arrastrando");
    document.body.classList.remove("separando-previa");
    delete document.body.dataset.eje;
    // el guardado se hace una vez al soltar, no en cada movimiento del puntero. `aplicar` solo lo
    // trae el marco de una capa flotante: persiste su tamaño en sus propias claves.
    aplicarPanel(true);
    aplicarLado(true);
    if (aplicar) aplicar(true);
    programarPintado();
  }

  // Las esquinas se llaman «noroeste», «noreste», «suroeste» y «sureste»: ni «norte» ni «sur»
  // aparecen como subcadena en las dos primeras, así que las direcciones se comparan exactas.
  function tocaElAlto(eje) {
    return eje === "norte" || eje === "sur" ||
      eje === "noroeste" || eje === "noreste" || eje === "suroeste" || eje === "sureste";
  }

  function esHorizontal(eje) {
    return eje === "oeste" || eje === "este" ||
      eje === "noroeste" || eje === "noreste" || eje === "suroeste" || eje === "sureste";
  }

  function aplicarArrastre(dx, dy) {
    if (!arrastre) return;
    const { eje, base, limites, fijar } = arrastre;
    const nueva = cajaRedimensionada(base, eje, dx, dy, limites());
    fijar(nueva, tocaElAlto(eje));
  }

  // `altura` distingue un arrastre horizontal (que no debe fijar el alto) de uno vertical o de una
  // esquina; sin él, mover la arista izquierda convertiría el panel en una tarjeta de alto fijo.
  function fijarPanel(nueva, altura) {
    querida.ancho = nueva.ancho;
    if (altura) {
      querida.alto = Number.isFinite(nueva.alto) ? nueva.alto : null;
      querida.arriba = nueva.arriba;
    }
    aplicarPanel(false);
  }

  function fijarLado(nueva, altura) {
    queridaLado.ancho = nueva.ancho;
    if (altura) {
      queridaLado.alto = Number.isFinite(nueva.alto) ? nueva.alto : null;
      queridaLado.arriba = nueva.arriba;
    }
    aplicarLado(false);
  }

  // Teclado de un tirador enfocable. Las flechas del eje mueven `PASO` px (`Shift`, `PASO_GRANDE`),
  // `Home` y `End` van al mínimo y al máximo, y en la arista izquierda `Alt+↑/↓` cambia el alto.
  function conectarTeclado(tirador, config) {
    tirador.addEventListener("keydown", (e) => {
      const { eje, limites, fijar, esAncho } = config;
      const paso = e.shiftKey ? PASO_GRANDE : PASO;
      let dx = 0;
      let dy = 0;
      let destino = null;
      const base = config.base();
      if (esAncho) {
        if (e.key === "ArrowLeft") dx = -paso;
        else if (e.key === "ArrowRight") dx = paso;
        else if (e.key === "Home") destino = { ...base, ancho: limites().anchoMin };
        else if (e.key === "End") destino = { ...base, ancho: limites().anchoMax };
        else if (e.altKey && e.key === "ArrowUp") dy = -paso;
        else if (e.altKey && e.key === "ArrowDown") dy = paso;
        else return;
      } else {
        if (e.key === "ArrowUp") dy = -paso;
        else if (e.key === "ArrowDown") dy = paso;
        else if (e.key === "Home") destino = { ...base, alto: limites().altoMin, arriba: base.arriba + base.alto - limites().altoMin };
        else if (e.key === "End") destino = { ...base, alto: limites().altoMax, arriba: 0 };
        else return;
      }
      e.preventDefault();
      const tocaAlto = dy !== 0 || !esAncho;
      // el alto y el ancho se aplican por separado: componer el nombre del eje daría cadenas que
      // el reparto no reconoce
      let nueva = base;
      if (dy !== 0) nueva = cajaRedimensionada(nueva, dy < 0 ? "norte" : "sur", 0, dy, limites());
      if (destino) nueva = { ...nueva, ...destino };
      else if (dx !== 0) nueva = cajaRedimensionada(nueva, eje, dx, 0, limites());
      fijar(nueva, tocaAlto);
      // con el teclado no hay «soltar»: la preferencia se guarda en cada paso
      config.aplicar(true);
      programarPintado();
    });
  }

  function montarMarco(marco, config) {
    if (!marco) return;
    for (const tirador of marco.querySelectorAll(".tirador-previa")) {
      const eje = tirador.dataset.eje || "";
      const esAncho = esHorizontal(eje);
      tirador.addEventListener("pointerdown", (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        if (estrecho()) return;
        arrastre = {
          tirador,
          eje,
          x: e.clientX,
          y: e.clientY,
          base: cajaDelArrastre(marco, config.caja()),
          limites: config.limites,
          fijar: config.fijar,
          aplicar: config.aplicar,
        };
        try { tirador.setPointerCapture(e.pointerId); } catch (err) { /* puntero sintético */ }
        tirador.classList.add("arrastrando");
        document.body.classList.add("separando-previa");
        document.body.dataset.eje = eje;
        e.preventDefault();
      });
      // doble clic: vuelve al tamaño de siempre, sin tocar el modelo ni perder el modo
      tirador.addEventListener("dblclick", () => {
        config.reiniciar();
        config.aplicar(true);
        programarPintado();
      });
      if (tirador.tabIndex >= 0) {
        conectarTeclado(tirador, {
          eje,
          esAncho,
          limites: config.limites,
          fijar: config.fijar,
          aplicar: config.aplicar,
          base: () => cajaDelArrastre(marco, config.caja()),
        });
      }
    }
  }

  // --- visibilidad -------------------------------------------------------------------------
  function aplicarVisible(valor, persistir) {
    visible = !!valor;
    if (!visible && editando) aplicarEditable(false);
    if (!visible && edicionEjecucion) cerrarEdicionEjecucion();
    const marco = marcoPanel();
    const panel = el("previa-lateral");
    const separador = el("separador-previa");
    const boton = el("previa-alternar");
    if (marco) marco.hidden = !visible;
    if (panel) panel.hidden = !visible;
    if (separador) separador.hidden = !visible;
    if (boton) {
      boton.setAttribute("aria-expanded", String(visible));
      boton.classList.toggle("activo", visible);
    }
    if (persistir) guardarClave(CLAVE_VISIBLE, visible ? "1" : "0");
    // el modo «en vez de» de la flotante puede dejar el panel oculto sin borrarlo del DOM
    sincronizarPanelConFlotante();
    // la capa del registro vuelve con el panel: si estaba oculta, su caja era cero y se coloca ahora
    if (visible && modo === "render") aplicarModoFlotante("panel", false);
    if (!visible && !vistaActiva()) return;
    if (modo === "render") pintarRender();
    else { pintarVivo(); programarVivo(0); }
  }

  // --- Vista previa / Emulador --------------------------------------------------------------
  function aplicarModo(valor, persistir) {
    // una preferencia vieja (`xml`) era el nombre anterior del mismo panel dibujado
    modo = valor === "render" ? "render" : "vivo";
    if (modo !== "render" && edicionEjecucion) cerrarEdicionEjecucion();
    // salir del emulador no puede dejar su superficie fija tapando la vista previa del layout
    if (modo !== "render") {
      if (completa.panel) aplicarCompleta("panel", false);
      if (completa.vista) aplicarCompleta("vista", false);
    }
    // el modo editar no existe sobre el emulador con eventos: cambiar de lectura lo apaga
    if (modo === "render" && editando) aplicarEditable(false);
    // `vivo` es la vista previa dibujada del layout y `render` el emulador con eventos: los dos
    // grupos van en ese orden (botón y sección). No inverterlos: el botón «Vista previa» llama a
    // `aplicarModo("vivo")` y el «Emulador» a `aplicarModo("render")`, igual que el modo editar.
    const grupos = [
      { botones: ["previa-modo-vivo", "previa-modo-emulador"], secciones: ["previa-vivo", "previa-render"] },
      { botones: ["vista-modo-previa", "vista-modo-emulador"], secciones: ["vista-layout", "vista-emulador"] },
    ];
    for (const grupo of grupos) {
      for (const [id, activo] of [[grupo.botones[0], modo === "vivo"], [grupo.botones[1], modo === "render"]]) {
        const boton = el(id);
        if (!boton) continue;
        boton.classList.toggle("activo", activo);
        boton.setAttribute("aria-selected", String(activo));
        boton.tabIndex = activo ? 0 : -1;
      }
      const seccionLayout = el(grupo.secciones[0]);
      const seccionEmulador = el(grupo.secciones[1]);
      if (seccionLayout) seccionLayout.hidden = modo !== "vivo";
      if (seccionEmulador) seccionEmulador.hidden = modo !== "render";
    }
    // el registro del panel es una capa: si estaba oculto en Vista previa y aún no tenía caja, se
    // coloca ahora que el emulador se ve; si ya tenía posición, solo se reacota a la ventana
    if (modo === "render") aplicarModoFlotante("panel", false);
    if (persistir) guardarClave(CLAVE_MODO, modo);
    if (!visible && !vistaActiva()) return;
    if (modo === "render") pintarRender();
    else { pintarVivo(); programarVivo(0); }
  }

  function conectarModos() {
    const grupos = [
      { botones: [["previa-modo-vivo", "vivo"], ["previa-modo-emulador", "render"]],
        destinos: { vivo: "previa-modo-vivo", render: "previa-modo-emulador" } },
      { botones: [["vista-modo-previa", "vivo"], ["vista-modo-emulador", "render"]],
        destinos: { vivo: "vista-modo-previa", render: "vista-modo-emulador" } },
    ];
    for (const grupo of grupos) {
      for (const [id, valor] of grupo.botones) {
        const boton = el(id);
        if (!boton) continue;
        boton.addEventListener("click", () => aplicarModo(valor, true));
        boton.addEventListener("keydown", (e) => moverFocoModo(e, grupo.destinos));
      }
    }
  }

  // role="tab" sin flechas deja el teclado a medias: las dos pestañas de cada grupo se recorren con
  // las flechas, Home y End, como en cualquier tablist.
  function moverFocoModo(e, destinos) {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const destino = e.key === "ArrowLeft" || e.key === "Home" ? "vivo" : "render";
    aplicarModo(destino, true);
    const boton = el(destinos[destino]);
    if (boton) boton.focus();
  }

  // --- consola de la ejecución -------------------------------------------------------------
  // El número de secuencia del intérprete puede caer a 0 (`resumenEjecucion` lo normaliza). Un
  // contador local monotóno, independiente del DOM, da la base de clave en ese caso: usar
  // `lista.children.length` duplicaba las líneas en cada repintado.
  let contadorLocal = 1;
  let contadorSoltadas = 1;
  let contadorSwaps = 1;

  function claseDeNivel(nivel) {
    return nivel === "WARN" ? "aviso" : nivel === "ERROR" ? "peligro" : "captura";
  }

  // El sello viaja en atributos y se muestra con `::before` (CSS): el `textContent` de cada línea
  // sigue siendo solo el dato del intérprete, que es lo que comprueban las pruebas de fidelidad.
  function anadirSellos(li, entrada) {
    const tiempo = document.createElement("span");
    tiempo.className = "registro-tiempo";
    tiempo.setAttribute("aria-hidden", "true");
    tiempo.dataset.tiempo = formatoTiempo(entrada.tMs);
    const nivel = document.createElement("span");
    nivel.className = "registro-nivel";
    nivel.setAttribute("aria-hidden", "true");
    nivel.dataset.nivel = entrada.nivel;
    li.appendChild(tiempo);
    li.appendChild(nivel);
  }

  function aplicarFilasOcultas() {
    for (const li of document.querySelectorAll(".previa-log-lista li[data-nivel]")) {
      const grupo = grupoDeFiltro(li);
      const nivel = grupo ? filtroNivel[grupo] : "TODO";
      li.hidden = nivel !== "TODO" && li.dataset.nivel !== nivel;
    }
  }

  function aplicarFiltroNivel(nivel, grupo) {
    const g = GRUPOS_FILTRO.includes(grupo) ? grupo : "panel/registro";
    filtroNivel[g] = NIVELES_FILTRO.includes(nivel) ? nivel : "TODO";
    guardarClave(claveFiltro(g), filtroNivel[g]);
    for (const boton of document.querySelectorAll(".previa-log-cab [data-nivel-filtro]")) {
      if (grupoDeFiltro(boton) !== g) continue;
      const activo = boton.dataset.nivelFiltro === filtroNivel[g];
      boton.classList.toggle("activo", activo);
      boton.setAttribute("aria-pressed", String(activo));
    }
    aplicarFilasOcultas();
    return filtroNivel[g];
  }

  function fragmentoConsola(visibles) {
    const fragmento = document.createDocumentFragment();
    let marcada = false;
    for (const entrada of visibles) {
      const li = document.createElement("li");
      li.className = "previa-consola-linea";
      li.dataset.nivel = entrada.nivel;
      if (entrada.fidelidad && !marcada) {
        li.dataset.fidelidad = MARCA_FIDELIDAD_311;
        marcada = true;
      }
      const secuencia = document.createElement("span");
      secuencia.className = "previa-consola-secuencia";
      secuencia.textContent = String(entrada.secuencia || "");
      const origen = document.createElement("span");
      origen.className = "previa-consola-origen";
      origen.textContent = entrada.origen || "salida";
      const cuerpo = document.createElement("span");
      cuerpo.className = "previa-consola-texto";
      cuerpo.textContent = entrada.texto;
      li.appendChild(secuencia);
      li.appendChild(origen);
      li.appendChild(cuerpo);
      anadirSellos(li, entrada);
      fragmento.appendChild(li);
    }
    return fragmento;
  }

  function fragmentoRegistro(visibles) {
    const fragmento = document.createDocumentFragment();
    for (const entrada of visibles) {
      let li;
      if (entrada.separador || entrada.retiradas) {
        li = document.createElement("li");
        li.className = "registro-sesion";
        li.textContent = entrada.texto;
        li.dataset.nivel = entrada.nivel;
      } else {
        li = lineaLog(entrada.clase || claseDeNivel(entrada.nivel), entrada.origen, entrada.texto);
        anadirSellos(li, entrada);
      }
      li.dataset.nivel = entrada.nivel;
      fragmento.appendChild(li);
    }
    return fragmento;
  }

  // Los errores de carga se registran fuera del modelo. Repintar desde el buffer los hace visibles
  // en las dos superficies incluso cuando el preview falló y no publicó modelo nuevo.
  function repintarBuffers() {
    const registro = entradas({ canal: "registro" });
    const consola = entradas({ canal: "consola" });
    const fragRegistro = fragmentoRegistro(registro);
    const fragConsola = fragmentoConsola(consola);
    for (const superficie of SUPERFICIES) {
      const listaRegistro = el(superficie.log.lista);
      if (listaRegistro) listaRegistro.replaceChildren(fragRegistro.cloneNode(true));
      const listaConsola = el(superficie.consola.lista);
      if (listaConsola) listaConsola.replaceChildren(fragConsola.cloneNode(true));
      const vacioRegistro = el(superficie.log.vacio);
      if (vacioRegistro && registro.length) vacioRegistro.hidden = true;
      const vacioConsola = el(superficie.consola.vacio);
      if (vacioConsola && consola.length) vacioConsola.hidden = true;
    }
    aplicarFilasOcultas();
  }

  function limpiarLog(texto) {
    const visibles = entradas({ canal: "registro", desdeUltimoReinicio: true });
    const fragmento = fragmentoRegistro(visibles);
    for (const superficie of SUPERFICIES) {
      const lista = el(superficie.log.lista);
      const cabecera = el(superficie.log.cabecera);
      const vacio = el(superficie.log.vacio);
      if (lista) lista.replaceChildren(fragmento.cloneNode(true));
      if (cabecera) {
        cabecera.textContent = "sin ejecución";
        cabecera.classList.remove("con-error");
      }
      if (vacio) {
        vacio.hidden = visibles.length > 0;
        vacio.textContent = texto || MENSAJE_SIN_MODELO;
      }
    }
    aplicarFilasOcultas();
    limpiarConsola();
    limpiarOyentes();
  }

  // La consola de la app: solo `print`/`println`/`Log.*`. Se pinta con `textContent` y el número de
  // secuencia que trae el intérprete. El buffer conserva la sesión y las dos superficies pintan
  // desde él, así que alternar Registro/Consola o acoplar el panel no pierde ni duplica líneas.
  function limpiarConsola(texto) {
    const visibles = entradas({ canal: "consola", desdeUltimoReinicio: true });
    const fragmento = fragmentoConsola(visibles);
    for (const superficie of SUPERFICIES) {
      const lista = el(superficie.consola.lista);
      const cabecera = el(superficie.consola.cabecera);
      const vacio = el(superficie.consola.vacio);
      if (lista) lista.replaceChildren(fragmento.cloneNode(true));
      if (cabecera) cabecera.textContent = "sin salida";
      if (vacio) {
        vacio.hidden = visibles.length > 0;
        if (texto) vacio.textContent = texto;
      }
    }
    aplicarFilasOcultas();
  }

  // Marca de la aseveración de fidelidad del §311: identifica la primera línea de la consola de
  // una ejecución por su secuencia, no por su posición de pintado. El dedupe por clave deja una
  // sola línea aunque el modelo se repinta al acoplar o al entrar en Pantalla.
  const MARCA_FIDELIDAD_311 = "MARCA-FIDELIDAD-311";

  function pintarConsola(modelo) {
    const resumen = resumenEjecucion(modelo);
    if (resumen) {
      for (const linea of resumen.consola) {
        const n = Number(linea.secuencia);
        const numeroSecuencia = n > 0 ? n : contadorLocal++;
        registrarEvento("INFO", linea.origen || "salida", linea.texto, {
          canal: "consola", claveBase: "seq:" + numeroSecuencia,
          secuencia: numeroSecuencia, fidelidad: numeroSecuencia === 1, clase: "consola",
        });
      }
    }
    // El buffer conserva el historial, pero cada modelo pinta solo su arranque: los conteos y el
    // estado de la ejecución siguen siendo los del modelo vigente, no los de todas las sesiones.
    const visibles = entradas({ canal: "consola", desdeUltimoReinicio: true });
    const fragmento = fragmentoConsola(visibles);
    for (const superficie of SUPERFICIES) {
      const lista = el(superficie.consola.lista);
      const cabecera = el(superficie.consola.cabecera);
      const vacio = el(superficie.consola.vacio);
      if (!lista || !cabecera || !vacio) continue;
      lista.replaceChildren(fragmento.cloneNode(true));
      if (!resumen) {
        cabecera.textContent = "sin salida";
        vacio.hidden = false;
        vacio.textContent = "Compila el proyecto para ver lo que la app imprime.";
      } else {
        const clics = resumen.pulsaciones.length;
        cabecera.textContent = (resumen.consola.length === 1 ? "1 línea" : resumen.consola.length + " líneas") +
          " · " + clics + (clics === 1 ? " clic" : " clics");
        vacio.hidden = visibles.length > 0;
        if (!visibles.length) vacio.textContent = "La app no imprimió nada en esta ejecución.";
      }
    }
    aplicarFilasOcultas();
  }

  function lineaLog(clase, origen, texto) {
    const li = document.createElement("li");
    li.className = "previa-log-linea " + clase;
    const etiqueta = document.createElement("span");
    etiqueta.className = "previa-log-origen";
    etiqueta.textContent = origen;
    const cuerpo = document.createElement("span");
    cuerpo.className = "previa-log-texto";
    cuerpo.textContent = texto;
    li.appendChild(etiqueta);
    li.appendChild(cuerpo);
    return li;
  }

  function pintarLog(modelo) {
    const resumen = resumenEjecucion(modelo);
    const nativos = inventarioNativoDeModelo(modelo);
    const diagnosticosPorAviso = resumen
      ? indiceDiagnosticosPorAviso(resumen.diagnosticos) : new Map();
    const detallesDeCortes = resumen ? new Set(resumen.cortes.map((corte) => corte.detalle)) : new Set();
    if (resumen) {
      if (resumen.dexCargados.length) {
        registrarEvento("INFO", "DEX cargados:", resumen.dexCargados.join(", "),
          { canal: "registro", claveBase: "dex-cargados:0", clase: "diagnostico" });
      }
    }
    nativos.forEach((libreria, i) => {
      registrarEvento("WARN", "nativa no ejecutada:",
        libreria.ruta + " · ABI " + libreria.abi + " · " + libreria.tamano + " bytes (tamaño ZIP) · " +
          resumenInspeccionELF(libreria.elf),
        { canal: "registro", claveBase: "nativo:" + i + ":" + libreria.ruta, clase: "aviso" });
    });
    if (resumen) {
      resumen.intentosNativos.forEach((intento, i) => {
        const llamada = "System." + intento.funcion + "(\"" + intento.solicitada + "\")";
        const coincidencias = intento.coincidencias.map((entrada) =>
          entrada.ruta + " · ABI " + entrada.abi).join(" | ");
        const relacion = intento.relacion === "incluida-no-cargada"
          ? "coincide con " + coincidencias + "; no se cargó"
          : intento.relacion === "ausente-en-apk"
            ? "no hay coincidencia en el APK inspeccionado; no se cargó"
            : "no se pudo identificar un nombre .so; no se cargó";
        const contexto = [intento.actividad ? "actividad " + intento.actividad : "",
          intento.metodo ? "desde " + intento.metodo : ""].filter(Boolean).join(" · ");
        registrarEvento("WARN", "intento JNI:",
          [llamada, intento.biblioteca, contexto, relacion].filter(Boolean).join(" · "),
          { canal: "registro", claveBase: "intento-nativo:" + i, clase: "aviso" });
      });
      // La base lleva el índice de emisión: dos avisos idénticos del mismo modelo son dos entradas.
      resumen.capturas.forEach((captura, i) => {
        const origen = captura.origen || "captura";
        const conId = captura.id ? origen + " " + captura.id : origen;
        registrarEvento("INFO", conId + ":", captura.texto === "" ? "(sin texto)" : captura.texto,
          { canal: "registro", claveBase: "cap:" + i, clase: "captura" });
      });
      resumen.avisos.forEach((aviso, i) => {
        if (detallesDeCortes.has(aviso)) return;
        const grupo = diagnosticosPorAviso.get(aviso);
        const diagnostico = grupo && grupo.diagnostico;
        const etiquetasDiagnostico = {
          "api-no-soportada": "API no soportada",
          "api-rechazada": "API rechazada",
          "api-aproximada": "API aproximada",
        };
        const etiqueta = diagnostico
          ? (etiquetasDiagnostico[diagnostico.categoria] || "diagnóstico") + ":"
          : "aviso:";
        const contexto = grupo ? [...grupo.contextos].join(" | ") : "";
        registrarEvento("WARN", etiqueta, [contexto, aviso].filter(Boolean).join(" · "),
          { canal: "registro", claveBase: "aviso:" + i, clase: "aviso" });
      });
      resumen.cortes.forEach((corte, i) => {
        const etiquetas = {
          limite_pasos: "límite de pasos",
          limite_tareas: "límite de tareas",
          limite_pantallas: "límite de pantallas",
        };
        const contexto = [corte.actividad, corte.metodo].filter(Boolean).join(" · ");
        const conteo = corte.limite ? corte.ejecutados + "/" + corte.limite : "";
        const reloj = corte.relojSolicitado || corte.relojAlcanzado
          ? "reloj " + corte.relojAlcanzado + "/" + corte.relojSolicitado + " ms" : "";
        const tarea = corte.tarea ? "tarea " + corte.tarea : "";
        const detalle = [contexto, corte.destino ? "destino " + corte.destino : "", tarea,
          conteo, reloj, corte.detalle].filter(Boolean).join(" · ");
        const nivel = corte.tipo === "limite_pasos" ? "ERROR" : "WARN";
        registrarEvento(nivel, (etiquetas[corte.tipo] || "corte") + ":", detalle,
          { canal: "registro", claveBase: "corte:" + i, espejoConsola: false,
            clase: nivel === "ERROR" ? "peligro" : "aviso" });
      });
      resumen.intercambios.forEach((cambio, i) => {
        const id = cambio.clase && cambio.metodo ? cambio.clase + ":" + cambio.metodo : "i" + i;
        registrarEvento("INFO", "swap:", textoDeIntercambio(cambio),
          { canal: "registro", claveBase: "swap:" + id, clase: "intercambio" });
      });
      const errorEnCorte = resumen.cortes.some((corte) => corte.detalle === resumen.error);
      if (resumen.error && !errorEnCorte) {
        registrarEvento("ERROR", "error:", resumen.error,
          { canal: "registro", claveBase: "error:0", espejoConsola: true, clase: "peligro" });
      }
    }
    const visibles = entradas({ canal: "registro", desdeUltimoReinicio: true });
    const fragmento = fragmentoRegistro(visibles);
    for (const superficie of SUPERFICIES) {
      const lista = el(superficie.log.lista);
      const cabecera = el(superficie.log.cabecera);
      const vacio = el(superficie.log.vacio);
      if (!lista || !cabecera || !vacio) continue;
      lista.replaceChildren(fragmento.cloneNode(true));
      if (!resumen) {
        cabecera.textContent = "sin ejecución";
        cabecera.classList.remove("con-error");
        vacio.hidden = false;
        vacio.textContent = MENSAJE_SIN_EJECUCION;
      } else {
        const partes = [];
        if (resumen.metodo) partes.push(resumen.metodo);
        if (resumen.actividad) partes.push(resumen.actividad);
        partes.push(resumen.pasos + (resumen.pasos === 1 ? " paso" : " pasos"));
        if (resumen.dexCargados.length) {
          partes.push(resumen.dexCargados.length + " DEX");
        }
        if (resumen.nativos.length) {
          partes.push(resumen.nativos.length + " .so sin ejecutar");
        }
        if (resumen.cortes.length) {
          partes.push(resumen.cortes.length + (resumen.cortes.length === 1 ? " corte" : " cortes"));
        }
        if (resumen.interacciones) {
          // la misma palabra que el contador de pulsos: el registro y la cuenta hablan de lo mismo
          partes.push(resumen.interacciones + (resumen.interacciones === 1 ? " clic" : " clics"));
        }
        cabecera.textContent = partes.join(" · ");
        cabecera.classList.toggle("con-error", !!resumen.error || resumen.cortes.length > 0);
        vacio.hidden = visibles.length > 0;
        if (!visibles.length) vacio.textContent = "La ejecución no capturó escrituras ni dejó avisos.";
      }
    }
    aplicarFilasOcultas();
  }

  // --- clics del emulador -------------------------------------------------------------------
  function limpiarOyentes(texto) {
    for (const superficie of SUPERFICIES) {
      const caja = el(superficie.pulsos.caja);
      const cuenta = el(superficie.pulsos.cuenta);
      const nota = el(superficie.pulsos.nota);
      if (caja) caja.textContent = "";
      if (cuenta) cuenta.textContent = "sin clics";
      if (nota) {
        nota.hidden = false;
        if (texto) nota.textContent = texto;
      }
    }
  }

  async function saltarAOyente(row) {
    const origen = fuenteDeOyente(mapaFuenteListeners, row);
    if (!origen || typeof navegarFuenteOyente !== "function") return false;
    try {
      const rutaApk = apkActual.startsWith("/") ? apkActual : carpeta + "/" + apkActual;
      const bytesApk = await hospedador.bytes(rutaApk);
      if (!bytesApk || !await mapaDeFuentesSigueVigente(hospedador, mapaFuenteListeners, bytesApk)) {
        return { ok: false, motivo: "El APK o el código cambió desde la compilación que respalda esta ubicación." };
      }
      return await navegarFuenteOyente(row, origen);
    } catch (e) {
      return { ok: false, motivo: "No se pudo verificar la ubicación de fuente: " + String(e?.message || e) };
    }
  }

  function pintarEventosOyentes(caja, modelo, abiertoAnterior = false) {
    const eventos = eventosDeOyentes(modelo);
    if (!eventos.length) return;
    const details = document.createElement("details");
    details.className = "previa-eventos-oyentes";
    details.open = !!abiertoAnterior;
    const summary = document.createElement("summary");
    summary.textContent = "Callbacks efectivos (" + eventos.length + ")";
    details.appendChild(summary);
    const lista = document.createElement("ul");
    lista.className = "previa-eventos-oyentes-lista";
    for (const row of eventos) {
      const item = document.createElement("li");
      item.className = "previa-evento-oyente";
      const instancia = Number.isSafeInteger(Number(row.instanciaVista)) && Number(row.instanciaVista) > 0
        ? "Vista #" + Number(row.instanciaVista) : "Vista sin identidad";
      const target = row.seleccionable === true && row.destinoSeleccion
        ? " · destino " + String(row.destinoSeleccion)
        : " · no seleccionable" + (row.motivoNoSeleccion ? ": " + String(row.motivoNoSeleccion) : "");
      const identidad = document.createElement("p");
      identidad.className = "previa-evento-oyente-identidad";
      identidad.textContent = instancia + (row.idRef ? " · " + String(row.idRef) : " · sin ID de recurso") + target;
      item.appendChild(identidad);
      const callback = document.createElement("p");
      callback.className = "previa-evento-oyente-callback";
      const partes = [String(row.evento || "evento"), String(row.origen || "origen desconocido")];
      if (row.claseOyente) partes.push("listener " + String(row.claseOyente));
      if (row.clase && row.metodo) partes.push(String(row.clase) + "." + String(row.metodo) + String(row.proto || ""));
      callback.textContent = partes.join(" · ");
      item.appendChild(callback);
      if (row.archivo && Number.isInteger(Number(row.linea)) && Number(row.linea) > 0) {
        const posicion = document.createElement("p");
        posicion.className = "previa-evento-oyente-posicion";
        posicion.textContent = String(row.archivo) + ":" + Number(row.linea);
        item.appendChild(posicion);
      }
      const origen = fuenteDeOyente(mapaFuenteListeners, row);
      const navegar = document.createElement("button");
      navegar.type = "button";
      navegar.className = "previa-evento-oyente-fuente";
      navegar.textContent = "Abrir fuente";
      const noDisponible = !row.archivo || !Number(row.linea)
          ? "El DEX no publica una línea de fuente"
          : !origen
            ? "No hay una ruta única de proyecto para esta clase y archivo"
            : !mapaFuenteListeners
              ? "No hay un mapa de fuente de esta compilación"
              : "";
      navegar.disabled = !!noDisponible || typeof navegarFuenteOyente !== "function";
      if (noDisponible) navegar.title = noDisponible;
      navegar.addEventListener("click", async () => {
        navegar.disabled = true;
        const estado = item.querySelector("[data-listener-fuente-estado]");
        if (estado) estado.textContent = "Verificando APK y fuente…";
        const resultado = await saltarAOyente(row);
        if (estado) estado.textContent = resultado === true || resultado?.ok === true
          ? "Ubicación abierta en el editor."
          : (resultado?.motivo || "No se pudo abrir la ubicación de fuente.");
        navegar.disabled = !!noDisponible || typeof navegarFuenteOyente !== "function";
      });
      item.appendChild(navegar);
      const estado = document.createElement("span");
      estado.dataset.listenerFuenteEstado = "";
      estado.className = "previa-evento-oyente-estado";
      estado.setAttribute("role", "status");
      estado.textContent = noDisponible || (typeof navegarFuenteOyente !== "function"
        ? "La navegación a fuente no está disponible en esta sesión." : "");
      item.appendChild(estado);
      lista.appendChild(item);
    }
    details.appendChild(lista);
    caja.appendChild(details);
  }

  // Las vistas que responden a un clic, en las dos superficies. El botón de cada una pide el mismo
  // `--pulsar` que un toque sobre el canvas. Cuando no hay ejecución no se puede decir que la app
  // «no registró ningún OnClickListener»: eso solo se sabe después de ejecutar `onCreate`, así que
  // el aviso distingue los dos casos.
  function pintarOyentes(modelo) {
    const oyentes = oyentesDeModelo(modelo);
    const resumen = resumenEjecucion(modelo);
    // los clics que la pantalla declara haber ejecutado: el modelo los trae (`pulsaciones`) y, si
    // esta instancia acaba de pedir uno, la lista local ya los incluye; manda el mayor de los dos
    const entregados = Math.max(pulsos.length, resumen ? resumen.pulsaciones.length : 0);
    for (const superficie of SUPERFICIES) {
      const caja = el(superficie.pulsos.caja);
      const cuenta = el(superficie.pulsos.cuenta);
      const nota = el(superficie.pulsos.nota);
      if (!caja || !cuenta || !nota) continue;
      const eventosAbiertos = caja.querySelector(".previa-eventos-oyentes")?.open === true;
      caja.textContent = "";
      cuenta.textContent = entregados === 0 ? "sin clics"
        : entregados + (entregados === 1 ? " clic" : " clics");
      for (const o of oyentes) {
        const boton = document.createElement("button");
        boton.type = "button";
        boton.className = "previa-oyente";
        boton.dataset.idref = o.idRef;
        const etiqueta = o.texto ? o.id + " · " + o.texto : o.id;
        boton.textContent = etiqueta;
        boton.title = "Ejecutar el OnClickListener de " + o.id;
        boton.addEventListener("click", (e) => {
          e.preventDefault();
          pulsar(o.idRef);
        });
        caja.appendChild(boton);
      }
      pintarEventosOyentes(caja, modelo, eventosAbiertos);
      nota.hidden = oyentes.length > 0;
      if (oyentes.length) continue;
      if (!resumen) nota.textContent = MENSAJE_SIN_PULSOS;
      else if (resumen.error) nota.textContent = "La ejecución se detuvo antes de registrar oyentes: " + resumen.error;
      else nota.textContent = "Esta ejecución no registró ningún OnClickListener sobre una vista con id.";
    }
  }

  // Una sesión viva es la que ya publicó un modelo: el intérprete conserva su máquina y por eso
  // basta con mandar el paso nuevo. Sin modelo todavía no hay máquina que conservar y se reproduce
  // el guion completo, que es el único camino que existe sin `--sesion`.
  const sesionViva = () => !!resumenEjecucion(modeloActual());

  // El contador lo publica el worker en cada `terminado`. Con una sola instancia viva el swap no
  // lo incrementa; lo guardamos aquí para que `estado()` sirva a la comprobación de chromium.
  function recordarInstancias(r) {
    if (r && Number.isFinite(Number(r.instanciasWasm))) instanciasWasm = Number(r.instanciasWasm);
    if (r && Number.isFinite(Number(r.instanciasSesion))) instanciasSesion = Number(r.instanciasSesion);
  }

  // La ROM de las apps instaladas se escribe en OPFS al NACER el intérprete: `--rom` solo la lee
  // en el arranque, no en los pasos de una sesión ya viva. Un registro ilegible aborta el arranque:
  // omitir `--rom` activa la lista de compatibilidad antigua y fingiría instalaciones.
  async function rutaRomDePrevia() {
    return romDeInstaladas({
      hospedador, sesion: sesionInstaladas, conBloqueo: bloquear,
    });
  }

  function argvDelGuion(rom = "") {
    if (sesionViva()) {
      // todos los llamadores añaden UN paso antes de llegar aquí; reenviar `guion` entero hacía
      // que cuatro clics se ejecutaran ocho veces y que el swap repitiera los cuatro anteriores
      const paso = guion[guion.length - 1];
      return paso ? argvDeOrden(paso, idSesion)
        : argvDePrevia(guion, apkActual, locale, permisosConcedidos, rom, caracteristicas, perfilSistema);
    }
    return argvDeGuion(guion, apkActual, rom, caracteristicas, perfilSistema);
  }

  // Corre la orden y pinta el modelo que devuelva. Si la orden no se pudo entregar, deshace
  // el último paso para que la lista siga siendo válida y escribe el motivo en la línea del
  // emulador. Es el mismo camino para un clic, para abrir el menú, para elegir un ítem y para el
  // hot swap, que además necesita dejar su rechazo en el registro (`alFallar`).
  async function ejecutaGuion(desde, mensaje, { alFallar, sesionEsperada = null } = {}) {
    pulsando = true;
    mensajeVistaPreviaRender(mensaje);
    try {
      await hospedador.cwd(carpeta);
      if (sesionEsperada && (idSesion !== sesionEsperada || !sesionViva())) {
        throw new Error("la sesión cambió; no se reinició el emulador");
      }
      // Solo el arranque lleva `--rom`: en una sesión viva el intérprete ya nació con ella.
      const rom = (!sesionViva() || !guion.length) ? await rutaRomDePrevia() : "";
      const r = await puenteArchivo.ejecutar(argvDelGuion(rom));
      if (sesionEsperada && idSesion !== sesionEsperada) {
        throw new Error("la sesión cambió mientras se entregaban los recursos");
      }
      recordarInstancias(r);
      const modelo = modeloDeSalida(r && r.consola);
      if (!modelo || (sesionEsperada && r?.codigo !== 0)) {
        guion.length = desde;
        const lineas = String((r && (r.error || r.consola)) || "").trim().split("\n").filter(Boolean);
        const motivo = lineas.length ? lineas[lineas.length - 1].trim()
          : "la orden no devolvió un modelo legible";
        mensajeVistaPreviaRender(motivo);
        if (typeof alFallar === "function") alFallar(motivo);
        return null;
      }
      puenteArchivo.actualizar(modelo, r);
      // `pintarVistaPrevia` avisa por el evento; el panel se repinta con el modelo nuevo. La
      // identidad se guarda ANTES de avisar: el listener del evento ya puede reconocerlo como
      // «modelo de un clic» y no reiniciar `pulsos`, ni siquiera si el repintado llega más tarde.
      modeloDeClics = modelo;
      const pintado = pintarVistaPrevia(modelo);
      // el clic que arranca un Runnable pendiente enciende el pulso de pared; si la app no tiene
      // tareas vivas, `arrancar` no programa ningún golpe
      bombeoReloj.arrancar();
      return pintado;
    } catch (e) {
      if (!sesionEsperada || idSesion === sesionEsperada) guion.length = desde;
      const motivo = "no se pudo ejecutar la orden: " + (e && e.message ? e.message : e);
      mensajeVistaPreviaRender(motivo);
      // el rechazo también va al registro: deshacer el paso no basta, el usuario necesita saber
      // qué fichero no entró y por qué
      if (typeof alFallar === "function") alFallar(motivo);
      return null;
    } finally {
      pulsando = false;
      actualizarControlMetodoExacto();
    }
  }

  // --- el hot swap de un método --------------------------------------------------------------
  // El dex que el usuario suelta (o elige con el botón) va a OPFS y entra en el guion como un paso
  // más: `apkc preview` repite el guion entero, así que el intercambio ocurre en el orden en que se
  // pidió, la sesión conserva la identidad de sus objetos y la pantalla no se reinicia. La firma la
  // escribe el usuario; el modelo devuelve el resultado en `ejecucion.intercambios`.
  function registrarSwap(texto, clase) {
    const peligro = clase === "peligro";
    registrarEvento(peligro ? "ERROR" : clase === "aviso" ? "WARN" : "INFO",
      "swap:", texto, { canal: "registro", claveBase: "swap:i" + contadorSwaps++,
        espejoConsola: peligro, clase: clase || "aviso" });
    repintarBuffers();
  }

  function superficieDe(idSuperficie) {
    return SUPERFICIES.find((s) => s.id === idSuperficie) || SUPERFICIES[0];
  }

  function firmaDeSuperficie(idSuperficie) {
    const superficie = superficieDe(idSuperficie);
    const campo = superficie && superficie.intercambio ? el(superficie.intercambio.firma) : null;
    return campo && typeof campo.value === "string" ? campo.value.trim() : "";
  }

  async function intercambiarDexSoltado(archivo, idSuperficie, firmaDada, recursos = null) {
    if (!archivo) return null;
    const nombre = String(archivo.name || "el dex");
    const rechazar = (texto) => {
      mensajeVistaPreviaRender(texto);
      registrarSwap(texto, "peligro");
      return null;
    };
    if (apagado) return rechazar(MENSAJE_APAGADO);
    // La guarda se toma AQUÍ y ahora, no en `ejecutaGuion`: entre este punto y la ejecución hay
    // dos `await` (leer el fichero y escribirlo en OPFS), y dos drop seguidos la pasaban los dos,
    // dejando dos pasos en el guion y dos swaps donde el usuario pidió uno.
    if (pulsando) {
      return rechazar("no se intercambió " + nombre + ": el emulador está ejecutando otra orden; " +
        "espera a que termine.");
    }
    pulsando = true;
    ultimoMetodoExacto = null;
    actualizarControlMetodoExacto();
    // `ejecutaGuion` gestiona su propio `pulsando`; este `finally` solo suelta la reserva si el
    // swap se rechazó antes de llegar a ejecutar el guion.
    let ejecutando = false;
    try {
      // El modo cómodo manda la firma derivada del fuente; el camino avanzado sigue leyendo el
      // campo «swap» de la superficie donde se soltó el dex.
      const firma = firmaDada ? String(firmaDada).trim() : firmaDeSuperficie(idSuperficie);
      const malaFirma = motivoFirmaInvalida(firma);
      if (malaFirma) return rechazar("no se intercambió " + nombre + ": " + malaFirma);
      if (!resumenEjecucion(modeloActual())) {
        return rechazar("no se intercambió " + nombre + ": el emulador no tiene una sesión viva. " +
          "Compila el proyecto y espera su primera pantalla.");
      }
      let bytes;
      try {
        bytes = new Uint8Array(await archivo.arrayBuffer());
      } catch (e) {
        return rechazar("no se pudo leer " + nombre + ": " + (e && e.message ? e.message : e));
      }
      const rechazo = mensajeDexRechazado(nombre, bytes);
      if (rechazo) return rechazar(rechazo);
      const ruta = RUTA_DEX_SOLTADO + (++secuenciaIntercambio) + ".dex";
      try {
        const escrito = await hospedador.escribir(ruta, bytes);
        if (escrito && escrito.tipo === "error") {
          return rechazar("no se pudo guardar " + nombre + " en la zona de prueba: " + escrito.error);
        }
      } catch (e) {
        return rechazar("no se pudo guardar " + nombre + " en la zona de prueba: " +
          (e && e.message ? e.message : e));
      }
      // El worker tiene un espejo en memoria del árbol de OPFS. `recargar` solo refresca esta ruta
      // (y cierra los handles de su subárbol en fs-fragmento.js:579), así que se hace ANTES de la
      // orden y no a mitad: la sesión viva no debe encontrar un handle cerrado leyendo el dex.
      try {
        const refrescado = await hospedador.refrescar(ruta);
        if (refrescado && refrescado.tipo === "error") {
          return rechazar("no se pudo refrescar " + nombre + " en la zona de prueba: " + refrescado.error);
        }
      } catch (e) {
        return rechazar("no se pudo refrescar " + nombre + " en la zona de prueba: " +
          (e && e.message ? e.message : e));
      }
      // El apk del build entra en la zona OPFS de la sesión y se refresca antes de la orden, igual
      // que el dex: el intérprete lo abre con `--intercambiar-recursos` en esta MISMA orden y no debe
      // encontrarse un handle viejo. La ruta es relativa a `carpeta`, el cwd que `ejecutaGuion` fija
      // para el worker, de modo que el apk nuevo re-parsea ARSC/AXML sin cambiar el id de sesión.
      if (recursos && recursos.bytes && recursos.bytes.length) {
        const rutaRecursos = carpeta + "/" + recursos.ruta;
        try {
          const escrito = await hospedador.escribir(rutaRecursos, recursos.bytes);
          if (escrito && escrito.tipo === "error") {
            return rechazar("no se pudo guardar el apk del build en la sesión: " + escrito.error);
          }
        } catch (e) {
          return rechazar("no se pudo guardar el apk del build en la sesión: " +
            (e && e.message ? e.message : e));
        }
        try {
          const refrescado = await hospedador.refrescar(rutaRecursos);
          if (refrescado && refrescado.tipo === "error") {
            return rechazar("no se pudo refrescar el apk del build en la sesión: " + refrescado.error);
          }
        } catch (e) {
          return rechazar("no se pudo refrescar el apk del build en la sesión: " +
            (e && e.message ? e.message : e));
        }
      }
      const antes = guion.length;
      const paso = { tipo: "intercambiar", firma, ruta };
      if (recursos && recursos.bytes && recursos.bytes.length) paso.recursosRuta = recursos.ruta;
      guion.push(paso);
      ejecutando = true;
      const pintado = await ejecutaGuion(antes, "Intercambiando " + firma + " desde " + nombre + "…", {
        alFallar: (motivo) => registrarSwap("no se intercambió " + nombre + ": " + motivo, "peligro"),
      });
      if (!pintado) return null;
      // el modelo ya publicó el cambio y `pintarLog` lo pinta desde `ejecucion.intercambios`; esta
      // línea dice además de qué fichero vino, que el modelo no sabe
      const cambios = (resumenEjecucion(modeloActual()) || { intercambios: [] }).intercambios;
      const ultimo = cambios.length ? cambios[cambios.length - 1] : null;
      registrarSwap(ultimo
        ? "aplicado desde " + nombre + ": " + textoDeIntercambio(ultimo)
        : "aplicado desde " + nombre + ", pero el modelo no publicó el cambio", "aviso");
      return pintado;
    } finally {
      if (!ejecutando) { pulsando = false; actualizarControlMetodoExacto(); }
    }
  }

  // El modo cómodo: el dex ya compilado por la pestaña entra en el guion vivo con la firma que
  // manda el build, sin selector de ficheros y sin tocar el campo avanzado. Reutiliza la misma
  // guarda, validación, escritura en OPFS y registro del camino del arrastre. El apk del build
  // viaja como tercer argumento y se manda en la misma orden para que `main.xml` cambie sin
  // reiniciar; si no llega (quien llama desde la prueba con solo el dex) el swap sigue siendo
  // solo de código, que es el contrato antiguo.
  async function intercambiarDelBuild(bytes, firma, apkBytes) {
    const nombre = "build/app.apk";
    registrarSwap("intercambio automático desde " + nombre + ": " + String(firma || ""), "aviso");
    const copia = new Uint8Array(bytes || []);
    const archivo = { name: nombre, arrayBuffer: async () => copia.buffer };
    const rutaRecursosBuild = "build/app.apk";
    const recursos = apkBytes && apkBytes.length && rutaDeRecursosValida(rutaRecursosBuild)
      ? { bytes: apkBytes, ruta: rutaRecursosBuild }
      : null;
    const pintado = await intercambiarDexSoltado(archivo, SUPERFICIES[0].id, firma, recursos);
    if (!pintado) return null;
    const cambios = (resumenEjecucion(modeloActual()) || { intercambios: [] }).intercambios;
    const ultimo = cambios.length ? cambios[cambios.length - 1] : null;
    registrarSwap(ultimo
      ? "intercambio automático aplicado: " + textoDeIntercambio(ultimo)
      : "intercambio automático: el modelo no publicó el cambio", "aviso");
    return pintado;
  }

  // Los recursos solos no necesitan una firma Dalvik ni un DEX artificial.
  // La sesión tiene que ser del build del proyecto, no de una APK importada.
  function puedeIntercambiarRecursos(sesion, paquete) {
    return !apagado && !pulsando && origenPrevia === "build" &&
      apkActual === "build/app.apk" && sesionViva() && idSesion === sesion &&
      !!paquete && modeloActual()?.paquete === paquete;
  }

  async function intercambiarRecursosDelBuild(apkBytes, sesion, paquete) {
    const rechazar = (texto) => {
      mensajeVistaPreviaRender(texto);
      registrarSwap(texto, "peligro");
      return null;
    };
    if (!puedeIntercambiarRecursos(sesion, paquete)) {
      return rechazar("No se aplicaron los recursos: la sesión no es el build vivo del proyecto.");
    }
    if (!apkBytes || !apkBytes.length) return rechazar("No hay APK de recursos para aplicar.");
    pulsando = true;
    let ejecutando = false;
    try {
      // Ruta única, de modo que una segunda compilación nunca reescribe una
      // entrada anterior del guion. El intérprete valida el AXML antes de
      // sustituir su fuente de recursos.
      const ruta = "build/.apkc-recursos-" + (++secuenciaIntercambio) + ".apk";
      const completa = carpeta + "/" + ruta;
      const escrito = await hospedador.escribir(completa, new Uint8Array(apkBytes));
      if (escrito && escrito.tipo === "error") return rechazar("No se pudieron guardar los recursos: " + escrito.error);
      const refrescado = await hospedador.refrescar(completa);
      if (refrescado && refrescado.tipo === "error") return rechazar("No se pudieron refrescar los recursos: " + refrescado.error);
      if (idSesion !== sesion || apagado || origenPrevia !== "build" ||
          !sesionViva() || modeloActual()?.paquete !== paquete) {
        return rechazar("La sesión cambió; no se reinició ningún emulador.");
      }
      const desde = guion.length;
      guion.push({ tipo: "intercambiar-recursos", recursosRuta: ruta });
      ejecutando = true;
      const resultado = await ejecutaGuion(desde, "Aplicando solo recursos del proyecto…", {
        sesionEsperada: sesion,
        alFallar: (motivo) => registrarSwap("Recursos rechazados: " + motivo, "peligro"),
      });
      if (resultado) registrarSwap("Recursos aplicados sin intercambiar métodos ni reiniciar la sesión.", "aviso");
      return resultado;
    } catch (e) {
      return rechazar("No se pudieron aplicar los recursos: " + (e?.message || e));
    } finally {
      if (!ejecutando) { pulsando = false; actualizarControlMetodoExacto(); }
    }
  }

  // El camino avanzado del panel y de Pantalla: un campo con la firma y un botón que abre el
  // selector de ficheros. Queda plegado bajo «swap con .dex (avanzado)» para que el modo cómodo
  // —marcar la casilla al compilar— sea lo que se ve primero. Se monta aquí y no en el HTML para
  // no duplicar el marcado en las dos superficies y para que la prueba de node siga importando
  // el módulo sin DOM.
  function fichaMetodoExacto(esperada = null) {
    const worker = hospedador?.identidadWorker?.();
    const paquete = modeloActual()?.paquete;
    if (!worker || !paquete || !sesionViva() || apagado || instanciasSesion < 1 ||
        typeof hospedador?.metodoExactoLocal !== "function" || (!esperada && pulsando)) return null;
    const ficha = { worker, paquete, sesion:idSesion, instancia:instanciasSesion };
    if (esperada && Object.keys(ficha).some(k => ficha[k] !== esperada[k])) return null;
    return ficha;
  }

  function actualizarControlMetodoExacto() {
    if (ultimoMetodoExacto && !fichaMetodoExacto(ultimoMetodoExacto.ficha)) ultimoMetodoExacto = null;
    for (const { control, deshacer } of controlesMetodoExacto) {
      control.actualizar();
      deshacer.disabled = pulsando || !ultimoMetodoExacto;
      deshacer.title = ultimoMetodoExacto ? ultimoMetodoExacto.firma : "No hay revisión exacta vigente";
    }
  }

  async function ordenarMetodoExacto(ficha, firma, archivo, deshacer = false) {
    if (pulsando || !fichaMetodoExacto(ficha) || focoTexto || escrituraEnVuelo) {
      registrarSwap("La sesión cambió o tiene otra orden pendiente; no se modificó el método.", "peligro");
      return;
    }
    if (deshacer && (ultimoMetodoExacto?.ficha !== ficha || ultimoMetodoExacto.firma !== firma)) return;
    pulsando = true;
    actualizarControlMetodoExacto();
    try {
      const datos = deshacer ? undefined : await archivo.arrayBuffer();
      if (!fichaMetodoExacto(ficha) || (!deshacer && (!datos.byteLength || datos.byteLength > 2*1024*1024)))
        throw Error("La sesión cambió o el DEX no es válido.");
      puenteArchivo.limpiar();
      const r = await hospedador.metodoExactoLocal(ficha.worker, {
        tipo:deshacer ? "metodo-exacto-deshacer" : "metodo-exacto-local",
        sesion:ficha.sesion, instancia:ficha.instancia, paquete:ficha.paquete, firma,
        ...(deshacer ? {} : {datos}),
      });
      if (!fichaMetodoExacto(ficha)) throw Error("La sesión cambió durante la orden.");
      const modelo = modeloDeSalida(r?.consola);
      if (r?.codigo !== 0 || r.instanciasSesion !== ficha.instancia || modelo?.paquete !== ficha.paquete) {
        const detalle = String(r?.error || modelo?.ejecucion?.error || "El intérprete rechazó la revisión.");
        throw Error(detalle);
      }
      recordarInstancias(r);
      // Este paso pertenece únicamente al bucle vivo. No se añade al guion
      // que podría reproducirse al abrir otro APK ni se escribe un DEX en OPFS.
      modeloDeClics = modelo;
      ultimoMetodoExacto = deshacer ? null : {ficha, firma};
      pintarVistaPrevia(modelo);
      bombeoReloj.arrancar();
      registrarSwap(deshacer ? "Código anterior restaurado; el estado de la app se conserva."
        : "Solo el método seleccionado cambió; la APK y el proyecto siguen intactos.");
    } catch (e) {
      if (deshacer) ultimoMetodoExacto = null;
      registrarSwap("Método exacto rechazado: " + String(e?.message || e), "peligro");
    } finally {
      pulsando = false;
      actualizarControlMetodoExacto();
      actualizarControlMetodoExacto();
    }
  }

  function montarControlMetodoExacto() {
    if (!conDocumento()) return;
    for (const superficie of SUPERFICIES) {
      const barra = el(superficie.controles);
      if (!barra) continue;
      const montaje = document.createElement("div");
      montaje.className = "previa-metodo-exacto";
      const control = crearControlMetodoExacto(montaje, fichaMetodoExacto,
        (ficha, firma, archivo) => ordenarMetodoExacto(ficha, firma, archivo), "-" + superficie.id);
      const deshacer = document.createElement("button");
      deshacer.id = "deshacerMetodoExacto-" + superficie.id;
      deshacer.type = "button";
      deshacer.className = "previa-control";
      deshacer.textContent = "Deshacer método exacto";
      deshacer.disabled = true;
      deshacer.addEventListener("click", e => {
        if (!e.isTrusted || !ultimoMetodoExacto || deshacer.disabled) return;
        const { ficha, firma } = ultimoMetodoExacto;
        void ordenarMetodoExacto(ficha, firma, null, true);
      });
      montaje.append(deshacer);
      barra.append(montaje);
      controlesMetodoExacto.push({control, deshacer});
    }
    actualizarControlMetodoExacto();
  }

  function montarControlIntercambio() {
    if (!conDocumento()) return;
    for (const superficie of SUPERFICIES) {
      const barra = el(superficie.controles);
      if (!barra || el(superficie.intercambio.firma)) continue;
      const avanzado = document.createElement("details");
      avanzado.className = "previa-control-avanzado";
      const titulo = document.createElement("summary");
      titulo.textContent = "swap con .dex (avanzado)";
      titulo.title = "Intercambiar un método con un .dex elegido en el equipo";
      avanzado.appendChild(titulo);
      const caja = document.createElement("label");
      caja.className = "previa-control-campo";
      caja.title = "Descriptor de la clase y, si es un método, /metodo(proto). Sin /metodo se " +
        "cambian todos los métodos que el dex declare para esa clase.";
      const rotulo = document.createElement("span");
      rotulo.textContent = "swap";
      const campo = document.createElement("input");
      campo.id = superficie.intercambio.firma;
      campo.type = "text";
      campo.autocomplete = "off";
      campo.spellcheck = false;
      campo.placeholder = "Lcom/hola/Saludo;/metodo()I";
      // el ancho del CSS de `.previa-control-campo input` es para los números de pantalla: una
      // firma no cabe, y el ancho es de esta pieza, no del tema
      campo.style.width = "15em";
      campo.setAttribute("aria-label", "Clase y método a intercambiar (clase/metodo(proto))");
      caja.appendChild(rotulo);
      caja.appendChild(campo);
      avanzado.appendChild(caja);

      const boton = document.createElement("button");
      boton.id = superficie.intercambio.boton;
      boton.type = "button";
      boton.className = "previa-control";
      boton.textContent = "Intercambiar…";
      boton.title = "Elegir un .dex y sustituir ese método en la sesión viva, sin reiniciar el emulador";
      boton.setAttribute("aria-label", "Intercambiar un método con un fichero .dex");
      const fichero = document.createElement("input");
      fichero.id = superficie.intercambio.fichero;
      fichero.type = "file";
      fichero.accept = ".dex,application/x-dex,application/octet-stream";
      fichero.hidden = true;
      fichero.addEventListener("change", () => {
        const elegido = fichero.files && fichero.files[0];
        fichero.value = "";
        if (!elegido) return;
        intercambiarDexSoltado(elegido, superficie.id)
          .catch((e) => falloSilencioso("intercambiar el dex elegido", e));
      });
      boton.addEventListener("click", () => {
        if (typeof fichero.click === "function") fichero.click();
      });
      avanzado.appendChild(boton);
      avanzado.appendChild(fichero);
      barra.appendChild(avanzado);
    }
  }

  // --- el menú de opciones --------------------------------------------------------------------
  // El desplegable del menú: lo que la app añadió con `menu.add` en `onCreateOptionsMenu`. El botón
  // de tres puntos vive en la barra del emulador (se monta en `iniciar`, porque la página no lo
  // trae en su HTML) y la lista se pinta en una capa sobre el marco del teléfono. Es la única forma
  // de llegar a un menú que, en el aparato, abre la tecla Menú o el desbordamiento de la ActionBar.
  function montarMenuDeOpciones() {
    for (const superficie of SUPERFICIES) {
      const barra = el(superficie.controles);
      const canvas = el(superficie.canvasRender);
      if (!barra || !canvas || el(superficie.menu.control) || el(superficie.menu.lista)) continue;
      const boton = document.createElement("button");
      boton.id = superficie.menu.control;
      boton.type = "button";
      boton.className = "previa-control previa-menu-opciones";
      boton.title = "Abrir el menú de opciones de la app (onCreateOptionsMenu)";
      boton.setAttribute("aria-label", "Abrir el menú de opciones de la app");
      boton.setAttribute("aria-haspopup", "menu");
      boton.setAttribute("aria-expanded", "false");
      boton.setAttribute("aria-controls", superficie.menu.lista);
      boton.innerHTML = htmlConfiable('<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/>' +
        '<circle cx="12" cy="19" r="1.6"/></svg><span class="texto-boton">Menú</span>');
      boton.addEventListener("click", (e) => {
        e.preventDefault();
        alternarMenu(boton);
      });
      barra.appendChild(boton);

      const lista = document.createElement("div");
      lista.id = superficie.menu.lista;
      lista.className = "previa-menu-lista";
      lista.setAttribute("role", "menu");
      lista.setAttribute("aria-label", "Menú de opciones de la app");
      lista.hidden = true;
      (canvas.parentElement || canvas).appendChild(lista);
    }
  }

  // --- los permisos de la apk ----------------------------------------------------------------
  // El botón vive junto al de Menú y abre un `<dialog>` modal de verdad: foco atrapado por el
  // navegador, Escape para cerrar y devolución del foco al botón. El diálogo es una capa aparte
  // del teléfono (no se dibuja en su canvas), así que la pantalla de la app sigue legible.
  // Fija la identidad de la apk que se va a lanzar. Se llama ANTES de `hospedador.ejecutar`, para
  // que la decisión persistida viaje en la MISMA orden como `--permiso` y no llegue tarde con el
  // modelo. El paquete puede faltar al abrir; el hash, si se midió, distingue apks con la misma ruta.
  function fijarIdentidadPermisos(paquete, hash) {
    // Sin SHA medido no se fija nada: `paquete|sin-hash` sería una clave compartida entre builds
    // de contenido distinto. La comprobación vive aquí para que ninguna puerta pueda escribirla.
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) {
      idPermisosApk = "";
      return idPermisosApk;
    }
    idPermisosApk = identidadPermisos(paquete, hash);
    return idPermisosApk;
  }

  // La copia estable guarda el paquete en su ficha. Fijar la identidad desde esa ficha —y no con
  // un paquete vacío— es lo que mantiene UNA sola clave `paquete|sha256` entre `abrirFicha` y
  // «Usar última APK» tras recargar. Sin paquete (una apk soltada sin ficha) queda a propósito
  // `sin-paquete|sha256`; las dos claves nunca se mezclan para el mismo SHA. Si la ficha no se pudo
  // leer (`leerUltimaApk` devuelve `hay: true` con `meta: null`), no se fija ni se hidrata nada:
  // inventar `sin-paquete|sin-hash` daría a apks distintas la misma decisión.
  function fijarIdentidadDeUltima(meta) {
    if (!meta || typeof meta.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(meta.sha256)) return "";
    return fijarIdentidadPermisos(meta.paquete, meta.sha256);
  }

  // Mide el SHA de los bytes de la apk en pantalla y fija la identidad con el paquete conocido.
  // Es la puerta de las vías de build, que no traen hash en el modelo: sin bytes legibles se deja
  // la identidad vacía y no se escribe decisión alguna, en vez de usar una clave compartida.
  async function fijarIdentidadDeApkActual(paquete) {
    try {
      const bytes = await hospedador.bytes(apkActual);
      if (!bytes || !bytes.length) return "";
      return fijarIdentidadPermisos(paquete, await hashSha256(bytes));
    } catch (e) {
      falloSilencioso("medir el hash de " + apkActual, e);
      return "";
    }
  }

  // Única lectura de la decisión: la clave exacta de la identidad fijada. No se busca por sufijo
  // de ruta ni se elige por fecha: eso permitía que una apk soltada heredara la decisión de otra.
  // Solo LEE: ni hidratar ni abrir el diálogo escriben en el documento, OPFS o localStorage.
  function decisionGuardada() {
    return idPermisosApk ? leerDecision(idPermisosApk) : null;
  }

  // Pone en `permisosConcedidos` la decisión de la apk en pantalla, antes de pintar o lanzar
  // `preview`. Sin identidad o sin decisión el conjunto queda vacío: nunca se inventa un permiso.
  function hidratarPermisos() {
    const decision = decisionGuardada();
    permisosConcedidos = new Set(decision ? decision.concedidos : []);
    return permisosConcedidos;
  }

  async function declaracionesDeLaApk() {
    // La fuente es la APK en pantalla: su AndroidManifest.xml binario. Si no se puede leer (una
    // apk recién compilada todavía no está en OPFS), se cae al manifiesto de texto del proyecto.
    try {
      const bytes = await hospedador.bytes(apkActual);
      if (bytes && bytes.length) {
        const declarados = await permisosDeApk(bytes);
        if (declarados.length) return declarados;
      }
    } catch (e) { /* se prueba el manifiesto de texto */ }
    try {
      const texto = await hospedador.texto(carpeta + "/AndroidManifest.xml");
      if (texto) return permisosDeManifiesto(CODIFICADOR_UTF8.encode(texto));
    } catch (e) { /* sin manifiesto legible: la lista queda vacía */ }
    return [];
  }

  function resumenPermisos(dialogo) {
    const cuenta = dialogo && dialogo.querySelector(".previa-permisos-resumen");
    if (!cuenta) return;
    const concedidos = permisosDeclarados.filter((p) => permisosConcedidos.has(p)).length;
    cuenta.textContent = permisosDeclarados.length
      ? concedidos + " de " + permisosDeclarados.length + " concedidos"
      : "Esta apk no declara permisos";
  }

  function pintarPermisos(dialogo) {
    const lista = dialogo && dialogo.querySelector(".previa-permisos-lista");
    if (!lista) return;
    lista.replaceChildren();
    if (!permisosDeclarados.length) {
      const aviso = document.createElement("p");
      aviso.className = "previa-permisos-vacio";
      aviso.textContent = "No hay permisos declarados en el manifiesto de esta apk.";
      lista.appendChild(aviso);
      resumenPermisos(dialogo);
      return;
    }
    for (const nombre of permisosDeclarados) {
      const fila = document.createElement("label");
      fila.className = "previa-permisos-fila";
      const caja = document.createElement("input");
      caja.type = "checkbox";
      caja.className = "previa-permisos-caja";
      caja.checked = permisosConcedidos.has(nombre);
      caja.setAttribute("aria-label", "Conceder " + etiquetaPermiso(nombre));
      caja.addEventListener("change", () => {
        if (caja.checked) permisosConcedidos.add(nombre);
        else permisosConcedidos.delete(nombre);
        aplicarPermisos("Permiso actualizado: " + nombre);
      });
      const texto = document.createElement("span");
      texto.className = "previa-permisos-texto";
      const nombreLegible = document.createElement("strong");
      nombreLegible.textContent = etiquetaPermiso(nombre);
      const codigo = document.createElement("code");
      codigo.textContent = nombre;
      texto.append(nombreLegible, codigo);
      const rutas = rutasPermiso(nombre);
      if (rutas.length) {
        const nota = document.createElement("small");
        nota.className = "previa-permisos-ruta";
        nota.textContent = "Según la ROM: " + rutas.map((r) =>
          r.prefijo + (r.conceder ? " (acceso permitido)" : " (acceso denegado)")).join(" · ");
        texto.appendChild(nota);
      }
      fila.append(caja, texto);
      lista.appendChild(fila);
    }
    resumenPermisos(dialogo);
  }

  // Persistir y volver a lanzar `apkc preview` desde cero: el arranque lleva `--permiso` y la
  // máquina ejecuta `onCreate` otra vez, así que la pantalla refleja la decisión y no solo el
  // estado del diálogo. Los pulsos anteriores se descartan, como en un reinicio del dispositivo.
  // La decisión solo se escribe DESPUÉS de saber que la pantalla cambió: si el relanzamiento falla,
  // `ejecutarPreviewDe` devuelve null, se restauran los concedidos de la decisión guardada y se
  // repintan las casillas. Así no se anuncia un permiso que la app no llegó a ver.
  // Un `change` alcanza a otro mientras el `preview` anterior sigue en vuelo. Sin cerrojo, la
  // segunda llamada capturaba la decisión todavía no escrita por la primera y, si su lanzamiento
  // fallaba, restauraba esa decisión vieja sobre un `localStorage` ya actualizado: casillas y
  // decisión persistida discrepaban. Hay UNA orden en vuelo y solo se guarda la ÚLTIMA propuesta;
  // la siguiente lectura de `comprometido` ve lo que la anterior acaba de escribir.
  let aplicandoPermisos = false;
  let idPermisosEnVuelo = "";
  let propuestaPermisos = null;

  async function aplicarUnaPropuesta(id, propuesto, mensaje) {
    const comprometido = leerDecision(id);
    for (const superficie of SUPERFICIES) resumenPermisos(el(superficie.permisos.dialogo));
    reiniciarGuion(false, "permisos");
    const modelo = await ejecutarPreviewDe(apkActual);
    if (!modelo) {
      permisosConcedidos = new Set((comprometido && comprometido.concedidos) || []);
      for (const superficie of SUPERFICIES) pintarPermisos(el(superficie.permisos.dialogo));
      return null;
    }
    // `pintarVistaPrevia` ya hidrató el conjunto desde la decisión ANTIGUA: se guarda el propuesto
    // y se devuelve al conjunto en memoria para que la ficha y el estado del panel concuerden.
    if (id) guardarDecision(id, propuesto);
    permisosConcedidos = new Set(propuesto);
    mensajeEmulador(id ? mensaje : "No se pudo guardar la decisión: falta el hash de la apk.");
    return modelo;
  }

  async function aplicarPermisos(mensaje) {
    // La identidad se captura UNA vez: la imagen del build puede volver a medirse mientras el
    // preview vuela, y una propuesta coalescida no debe leer una decisión bajo una clave distinta.
    const id = idPermisosApk;
    const propuesto = new Set(permisosConcedidos);
    if (aplicandoPermisos) {
      // Coalescencia: si llegan tres conmutaciones durante el vuelo, solo se relanza UNA vez con la
      // tercera, no tres veces. Las propuestas intermedias no se escriben ni se anuncian.
      propuestaPermisos = { id: idPermisosEnVuelo, propuesto, mensaje };
      return null;
    }
    aplicandoPermisos = true;
    idPermisosEnVuelo = id;
    try {
      let actual = { id, propuesto, mensaje };
      let modelo = null;
      while (actual) {
        propuestaPermisos = null;
        modelo = await aplicarUnaPropuesta(actual.id, actual.propuesto, actual.mensaje);
        // La propuesta más nueva se aplica siempre, incluso si la anterior falló y restauró la
        // decisión comprometida: su `comprometido` se lee ahora, ya con la escritura anterior hecha.
        actual = propuestaPermisos;
      }
      return modelo;
    } finally {
      aplicandoPermisos = false;
      idPermisosEnVuelo = "";
    }
  }

  function montarPermisos() {
    for (const superficie of SUPERFICIES) {
      const barra = el(superficie.controles);
      if (!barra || el(superficie.permisos.control) || el(superficie.permisos.dialogo)) continue;
      const boton = document.createElement("button");
      boton.id = superficie.permisos.control;
      boton.type = "button";
      boton.className = "previa-control previa-permisos";
      boton.title = "Conceder o denegar los permisos que declara la apk";
      boton.setAttribute("aria-label", "Permisos de la apk");
      boton.setAttribute("aria-haspopup", "dialog");
      boton.setAttribute("aria-expanded", "false");
      boton.setAttribute("aria-controls", superficie.permisos.dialogo);
      boton.innerHTML = htmlConfiable('<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M12 3l7 3v5c0 4.4-2.9 8.3-7 10-4.1-1.7-7-5.6-7-10V6l7-3z"/>' +
        '<path d="M9 12l2 2 4-4"/></svg><span class="texto-boton">Permisos</span>');

      const dialogo = document.createElement("dialog");
      dialogo.id = superficie.permisos.dialogo;
      dialogo.className = "previa-permisos-dialogo";
      dialogo.setAttribute("aria-labelledby", superficie.permisos.dialogo + "-titulo");
      const titular = document.createElement("div");
      titular.className = "previa-permisos-cabecera";
      const h2 = document.createElement("h2");
      h2.id = superficie.permisos.dialogo + "-titulo";
      h2.textContent = "Permisos de la apk";
      const resumen = document.createElement("span");
      resumen.className = "previa-permisos-resumen";
      titular.append(h2, resumen);
      const lista = document.createElement("div");
      lista.className = "previa-permisos-lista";
      const acciones = document.createElement("div");
      acciones.className = "previa-permisos-acciones";
      const todos = document.createElement("button");
      todos.type = "button";
      todos.className = "previa-control";
      todos.textContent = "Conceder todos";
      todos.addEventListener("click", () => {
        permisosConcedidos = new Set(permisosDeclarados);
        pintarPermisos(dialogo);
        aplicarPermisos("Todos los permisos concedidos");
      });
      const ninguno = document.createElement("button");
      ninguno.type = "button";
      ninguno.className = "previa-control";
      ninguno.textContent = "Denegar todos";
      ninguno.addEventListener("click", () => {
        permisosConcedidos = new Set();
        pintarPermisos(dialogo);
        aplicarPermisos("Todos los permisos denegados");
      });
      const cerrar = document.createElement("button");
      cerrar.type = "button";
      cerrar.className = "previa-control";
      cerrar.textContent = "Cerrar";
      cerrar.addEventListener("click", () => dialogo.close());
      acciones.append(todos, ninguno, cerrar);
      dialogo.append(titular, lista, acciones);
      dialogo.addEventListener("close", () => {
        boton.setAttribute("aria-expanded", "false");
        boton.focus();
      });
      boton.addEventListener("click", async (e) => {
        e.preventDefault();
        // Cada apertura relee el manifiesto: una compilación o una apk soltada puede cambiarlo.
        // La decisión se lee con la MISMA identidad que usó el arranque: si el diálogo calculase
        // su propia clave con el paquete del modelo, una ficha con otro paquete mostraría casas
        // denegadas y al conmutar escribiría una clave nueva que el lanzamiento nunca encontraría.
        // Si todavía no se lanzó nada, se mide el SHA de la apk en pantalla y se completa con el
        // paquete conocido. Sin hash legible no se fija identidad: antes se escribía
        // `paquete|sin-hash`, una clave que compartían builds de contenido distinto.
        if (!idPermisosApk) {
          const modelo = modeloActual();
          await fijarIdentidadDeApkActual(modelo && modelo.paquete);
        }
        permisosDeclarados = await declaracionesDeLaApk();
        const decidido = decisionGuardada();
        permisosConcedidos = new Set(
          ((decidido && decidido.concedidos) || []).filter((p) => permisosDeclarados.includes(p)));
        pintarPermisos(dialogo);
        if (typeof dialogo.showModal === "function") dialogo.showModal();
        else { dialogo.hidden = false; dialogo.setAttribute("open", ""); }
        boton.setAttribute("aria-expanded", "true");
        const primera = dialogo.querySelector(".previa-permisos-caja");
        if (primera) primera.focus();
      });

      barra.appendChild(boton);
      document.body.appendChild(dialogo);
    }
  }

  // El Toast del aparato, como capa sobre el marco: `Toast.makeText(...).show()` no deja una vista
  // en el layout, así que el intérprete lo publica en `ejecucion.toast` y aquí se pinta unos
  // segundos sobre el teléfono. No cambia el tamaño del canvas ni intercepta clics.
  function montarToasts() {
    for (const superficie of SUPERFICIES) {
      const canvas = el(superficie.canvasRender);
      if (!canvas || el(superficie.toast)) continue;
      const capa = document.createElement("div");
      capa.id = superficie.toast;
      capa.className = "previa-toast";
      capa.setAttribute("role", "status");
      capa.setAttribute("aria-live", "polite");
      capa.setAttribute("aria-atomic", "true");
      capa.hidden = true;
      (canvas.parentElement || canvas).appendChild(capa);
    }
  }

  // El historial completo sigue en la consola: un fallo que se deja a propósito sin mensaje visible
  // (una imagen que no se puede importar, un refresco que no aplica) se registra aquí con contexto
  // en vez de desaparecer.
  function falloSilencioso(contexto, e) {
    console.warn("[apkc-previa] " + contexto + ": " + (e && e.message ? e.message : e));
  }

  // La firma distingue un aviso nuevo de un repintado del mismo modelo: si el usuario redimensiona
  // o entra en Pantalla, el Toast ya visible no vuelve a empezar su cuenta atrás; si la app vuelve a
  // avisar, hay una línea más con origen "Toast" y el aviso se muestra otra vez. Ni la identidad del
  // modelo ni la de `ejecucion` entran en la firma: el reloj reemitía el mismo contenido en objetos
  // nuevos y rearmaba el temporizador sin que existiera un aviso nuevo.
  function firmaDeToast(resumen) {
    if (!resumen || !resumen.toast) return "";
    const consola = Array.isArray(resumen.consola) ? resumen.consola : [];
    const avisos = consola.filter((linea) => linea && linea.origen === "Toast").length;
    return JSON.stringify([avisos, resumen.toast, resumen.pulsaciones, resumen.interacciones,
      consola.length, resumen.error]);
  }

  function pintarToast(modelo) {
    const resumen = apagado ? null : resumenEjecucion(modelo);
    const firma = firmaDeToast(resumen);
    if (!firma) {
      // sin Toast en el modelo: se oculta y se olvida la firma, para que una ejecución posterior con
      // el mismo texto pueda volver a enseñarlo
      toastFirma = "";
      ocultarToast();
      return;
    }
    if (firma === toastFirma) return;
    toastFirma = firma;
    for (const superficie of SUPERFICIES) {
      const capa = el(superficie.toast);
      if (!capa) continue;
      capa.textContent = resumen.toast;
      capa.hidden = false;
    }
    clearTimeout(toastTemporizador);
    toastTemporizador = setTimeout(() => { ocultarToast(); }, 3000);
  }

  function ocultarToast() {
    if (toastTemporizador) clearTimeout(toastTemporizador);
    toastTemporizador = 0;
    // `toastFirma` NO se borra aquí: un repintado del mismo modelo después de caducar no puede
    // resucitar el aviso; solo una ejecución con otra firma (u otro modelo sin Toast) lo cambia.
    for (const superficie of SUPERFICIES) {
      const capa = el(superficie.toast);
      if (!capa) continue;
      capa.hidden = true;
      capa.textContent = "";
    }
  }

  // Pinta el desplegable con lo que el modelo publicó. Solo se reconstruye cuando cambian el estado
  // o los ítems: un repintado del mismo modelo no puede robar el foco al botón recién pulsado.
  function pintarMenu(modelo) {
    const menu = menuDesplegado ? menuDeModelo(modelo) : null;
    const abierto = !!(menuDesplegado && menu && menu.abierto && menu.items.length);
    const clave = JSON.stringify({ abierto, items: abierto ? menu.items : null });
    if (clave === claveMenu) return;
    claveMenu = clave;
    for (const superficie of SUPERFICIES) {
      const boton = el(superficie.menu.control);
      const lista = el(superficie.menu.lista);
      if (boton) {
        boton.setAttribute("aria-expanded", abierto ? "true" : "false");
        boton.classList.toggle("activo", abierto);
      }
      if (!lista) continue;
      lista.textContent = "";
      lista.hidden = !abierto;
      if (!abierto) continue;
      for (const item of menu.items) {
        const opcion = document.createElement("button");
        opcion.type = "button";
        opcion.className = "previa-menu-item";
        opcion.dataset.idref = item.id;
        opcion.setAttribute("role", "menuitem");
        opcion.textContent = item.titulo || item.id;
        opcion.title = "Pulsar «" + (item.titulo || item.id) + "» del menú de opciones";
        opcion.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          pulsarItemMenu(item.id);
        });
        lista.appendChild(opcion);
      }
    }
  }

  // Pide la pantalla después de un clic. Se repite TODO el estado desde `onCreate` (más los clics
  // anteriores), así que la pantalla resultante es la misma siempre para la misma lista: el comando
  // no puede guardar la máquina entre invocaciones y no lo finge.
  async function pulsar(idRef) {
    if (apagado) { mensajeVistaPreviaRender(MENSAJE_APAGADO); return null; }
    if (pulsando || typeof idRef !== "string" || !idRef) return null;
    // el clic puede venir del panel o de la vista Pantalla: con que una superficie esté montada
    // ya hay dónde escribir el «Ejecutando el clic…» y el fallo
    if (!SUPERFICIES.some((s) => s.estadoRender && document.getElementById(s.estadoRender))) return null;
    const antesPulsos = pulsos.length;
    const antesGuion = guion.length;
    pulsos.push(idRef);
    guion.push({ tipo: "pulsar", valor: idRef });
    const pintado = await ejecutaGuion(antesGuion, "Ejecutando el clic " + pulsos.length + "…");
    if (!pintado) {
      pulsos.length = antesPulsos;
      guion.length = antesGuion;
    }
    return pintado;
  }

  // Avanzar a mano usa la MISMA orden y la MISMA sesión que el bombeo: es la opción que el
  // intérprete ya tenía por línea de orden, conservada en la pestaña. No añade pasos al guion ni
  // cambia el id de sesión; solo mueve el reloj lógico y repinta lo que la app publica.
  async function avanzarManualmente(ms) {
    if (apagado || pulsando) return null;
    const numero = Number(ms);
    const delta = Number.isFinite(numero) && numero > 0 ? Math.floor(numero) : 0;
    pulsando = true;
    mensajeVistaPreviaRender("Avanzando el reloj " + delta + " ms…");
    try {
      await hospedador.cwd(carpeta);
      const r = await puenteArchivo.ejecutar(argvDeAvance(idSesion, delta));
      recordarInstancias(r);
      const modelo = modeloDeSalida(r && r.consola);
      if (!modelo) return null;
      puenteArchivo.actualizar(modelo, r);
      modeloDeClics = modelo;
      const pintado = pintarVistaPrevia(modelo);
      bombeoReloj.arrancar();
      return pintado;
    } catch (e) {
      mensajeVistaPreviaRender("no se pudo avanzar el reloj: " + (e && e.message ? e.message : e));
      return null;
    } finally {
      pulsando = false;
      actualizarControlMetodoExacto();
    }
  }

  // Despliega el menú de opciones: añade `--menu` al guion y pinta los ítems que la app construyó
  // con `menu.add` en su `onCreateOptionsMenu`. Sin ejecución no se inventa nada: se pide compilar.
  async function abrirMenu() {
    if (apagado) { mensajeVistaPreviaRender(MENSAJE_APAGADO); return null; }
    if (pulsando) return null;
    if (!SUPERFICIES.some((s) => s.estadoRender && document.getElementById(s.estadoRender))) return null;
    const resumen = resumenEjecucion(modeloActual());
    if (!resumen) { mensajeVistaPreviaRender(MENSAJE_SIN_PULSOS); return null; }
    const antesGuion = guion.length;
    guion.push({ tipo: "menu" });
    const pintado = await ejecutaGuion(antesGuion, "Abriendo el menú de opciones…");
    if (!pintado) { menuDesplegado = false; pintarMenu(modeloActual()); return null; }
    const menu = menuDeModelo(modeloDeClics);
    if (!menu || !menu.items.length) {
      menuDesplegado = false;
      mensajeVistaPreviaRender(menu && !menu.abierto
        ? "onCreateOptionsMenu devolvió false: el menú de opciones no se muestra."
        : "La app no añadió ningún ítem al menú de opciones (menu.add).");
      pintarMenu(modeloDeClics);
      return null;
    }
    if (!menu.abierto) {
      menuDesplegado = false;
      mensajeVistaPreviaRender("onCreateOptionsMenu devolvió false: el menú de opciones no se muestra.");
      pintarMenu(modeloDeClics);
      return null;
    }
    menuDesplegado = true;
    pintarMenu(modeloDeClics);
    return pintado;
  }

  // Pulsa un ítem del menú abierto: añade `--menu-item` al guion y deja que el intérprete corra su
  // `OnMenuItemClickListener` y, si no lo consume, el `onOptionsItemSelected` de la actividad.
  async function pulsarItemMenu(idRef) {
    if (apagado) { mensajeVistaPreviaRender(MENSAJE_APAGADO); return null; }
    if (pulsando || typeof idRef !== "string" || !idRef) return null;
    if (!SUPERFICIES.some((s) => s.estadoRender && document.getElementById(s.estadoRender))) return null;
    const antesGuion = guion.length;
    guion.push({ tipo: "menu-item", valor: idRef });
    menuDesplegado = false;
    const pintado = await ejecutaGuion(antesGuion, "Pulsando el ítem " + idRef + " del menú…");
    if (!pintado) { menuDesplegado = false; pintarMenu(modeloActual()); }
    return pintado;
  }

  // Abre o cierra el desplegable desde el botón de tres puntos. Cerrarlo no ejecuta nada: es estado
  // de la interfaz; los ítems solo se piden al intérprete al abrir y al pulsarlos.
  function alternarMenu(boton) {
    if (menuDesplegado) { cerrarMenu(); if (boton && boton.focus) boton.focus(); return; }
    const modelo = modeloActual();
    if (apagado) { mensajeVistaPreviaRender(MENSAJE_APAGADO); return; }
    if (!resumenEjecucion(modelo)) { mensajeVistaPreviaRender(MENSAJE_SIN_PULSOS); return; }
    abrirMenu();
  }

  function cerrarMenu() {
    if (!menuDesplegado) return;
    menuDesplegado = false;
    pintarMenu(modeloActual());
  }

  // Un modelo nuevo (compilación, apk soltada, reinicio) empieza otra ejecución: los clics y las
  // órdenes del menú anteriores dejan de valer y el desplegable se cierra.
  function reiniciarGuion(sesionNueva = false, motivo = "") {
    if (edicionEjecucion) cerrarEdicionEjecucion();
    // una apk o un build nuevo cierra la máquina anterior: ningún golpe pendiente puede avanzar
    // el reloj de la sesión que se acaba de descartar
    bombeoReloj.detener();
    cerrarCampoTexto(false);
    pulsos = [];
    guion = [];
    // otra pantalla empieza arriba: un desplazamiento de la ejecución anterior no debe dejar el
    // primer renglón fuera del lienzo cuando el modelo nuevo cabe entero.
    desplazamientoPorCanvas.clear();
    // otra apk o otro build: se cierra la máquina anterior y la nueva estrena sesión. El worker
    // libera su instancia al ver el id nuevo; cerrar aquí evita mezclar estados de dos builds.
    idSesion = "previa-" + (++contadorSesiones);
    ultimoMetodoExacto = null;
    actualizarControlMetodoExacto();
    if (temporizadorBufferPTY) clearTimeout(temporizadorBufferPTY);
    temporizadorBufferPTY = 0;
    bufferPTY = [];
    for (const temporizador of temporizadoresRedimensionPTY.values()) clearTimeout(temporizador);
    temporizadoresRedimensionPTY.clear();
    dimensionesPTYEnviadas.clear();
    permisosHelperSesion.clear();
    modeloDeClics = null;
    menuDesplegado = false;
    claveMenu = "";
    // el texto tecleado era estado de la ejecución anterior: una compilación o una apk nueva
    // arrancan desde `onCreate` y no heredan lo que el usuario escribió en la pantalla anterior
    textosEscritos.clear();
    // Rearma el dedupe para que la misma secuencia vuelva a aceptarse en la ejecución nueva, y toma
    // la marca que usan `limpiarLog`/`limpiarConsola` para pintar solo este arranque. El historial
    // del buffer no se borra. Solo una apk o un build nuevo abren una sesión con separador.
    reiniciarDedupe();
    if (sesionNueva) siguienteSesion(motivo || "nueva ejecución");
  }

  function mensajeVistaPreviaRender(texto) {
    for (const superficie of SUPERFICIES) {
      const estado = superficie.estadoRender ? el(superficie.estadoRender) : null;
      if (estado) estado.textContent = texto;
    }
    detalleEmulador(texto);
  }

  // El detalle del modelo se enseña en la capa flotante (que no empuja el canvas) y en el `title`
  // del canvas, para no perderlo cuando el panel está cerrado o minimizado. La línea `role=status`
  // sigue llevando el texto para `aria-live`, pero está fuera del flujo.
  function detalleEmulador(texto) {
    const limpio = String(texto || "");
    for (const id of ["previa-detalle-modelo", "vista-lado-detalle"]) {
      const caja = el(id);
      if (caja) caja.textContent = limpio;
    }
    for (const id of ["previa-lateral-canvas", "vista-previa"]) {
      const canvas = el(id);
      if (canvas) ponerPistaSoltar(canvas, limpio);
    }
  }

  // El título del canvas lleva el detalle del modelo y, detrás, la pista de que ahí se puede soltar
  // un apk: se pone y se conserva desde un solo sitio para que no se pisen.
  function ponerPistaSoltar(canvas, detalle) {
    if (!canvas) return;
    const limpio = String(detalle || "").replace(" · " + PISTA_SOLTAR_APK, "").trim();
    canvas.title = limpio ? limpio + " · " + PISTA_SOLTAR_APK : PISTA_SOLTAR_APK;
  }

  // --- progreso del apk soltado --------------------------------------------------------------
  // El usuario tiene que ver que el arrastre hizo algo: una barra indeterminada y el nombre del
  // fichero dentro del marco del teléfono, en las tres superficies, y el mismo texto en la línea de
  // estado y en el registro del emulador. El resultado sustituye a la barra en ese mismo sitio y se
  // queda ahí hasta que el usuario pulsa el emulador o suelta otro fichero.
  let progresoToken = 0;
  let progresoDesde = 0;
  // Doble guardia para el aviso de fin de carga: `clearTimeout` al empezar/cerrar y, dentro del
  // callback, el token. Si hay un error reciente se reprograma una sola vez a 12 s; en `error` no
  // se programa nada, para no tapar el fallo.
  let avisoTemporizador = null;
  function pintarProgresoApk(texto, estado) {
    for (const id of PROGRESOS) {
      const caja = el(id);
      if (!caja) continue;
      const rotulo = caja.querySelector(".previa-progreso-texto");
      if (rotulo) rotulo.textContent = String(texto || "");
      caja.hidden = !texto;
      caja.classList.toggle("listo", estado === "listo");
      caja.classList.toggle("error", estado === "error");
    }
  }
  function empezarProgresoApk(texto) {
    clearTimeout(avisoTemporizador);
    avisoTemporizador = null;
    progresoToken += 1;
    progresoDesde = Date.now();
    pintarProgresoApk(texto, "cargando");
    return progresoToken;
  }
  // El token evita que dos cargas se pisen el mensaje: solo la última escribe su resultado.
  async function terminarProgresoApk(token, texto, estado) {
    if (token !== progresoToken) return;
    const falta = MINIMO_PROGRESO - (Date.now() - progresoDesde);
    if (falta > 0) await new Promise((ok) => setTimeout(ok, falta));
    if (token !== progresoToken) return;
    pintarProgresoApk(texto, estado);
    if (estado !== "listo") return;
    clearTimeout(avisoTemporizador);
    avisoTemporizador = setTimeout(() => {
      if (token !== progresoToken) return;
      if (hayErrorReciente(4000)) {
        avisoTemporizador = setTimeout(() => {
          if (token !== progresoToken) return;
          avisoTemporizador = null;
          cerrarProgresoApk();
        }, 12000);
        return;
      }
      avisoTemporizador = null;
      cerrarProgresoApk();
    }, 4500);
  }
  function cerrarProgresoApk() {
    clearTimeout(avisoTemporizador);
    avisoTemporizador = null;
    progresoToken += 1;
    pintarProgresoApk("", "");
  }
  // La línea del registro del emulador, en las dos superficies: lo que se soltó se lee también ahí
  // y no solo en la línea de estado.
  function registrarSoltada(texto, clase) {
    const peligro = clase === "peligro";
    registrarEvento(peligro ? "ERROR" : clase === "aviso" ? "WARN" : "INFO",
      "soltar:", texto, { canal: "registro", claveBase: "soltada:" + contadorSoltadas++,
        espejoConsola: peligro, clase: clase || "aviso" });
    repintarBuffers();
  }

  // --- energía, tamaño y última apk ---------------------------------------------------------
  // La copia estable la escribe `pestana.js` después de un build correcto. Aquí solo se lee para
  // decir si hay, y se usa como fuente de `apkc preview` sin volver a compilar.
  function actualizarEnergiaBotones() {
    for (const id of ["previa-energia", "vista-energia"]) {
      const boton = el(id);
      if (!boton) continue;
      boton.setAttribute("aria-pressed", String(!apagado));
      const titulo = apagado ? "Encender el emulador con la última apk guardada" : "Apagar el emulador";
      boton.title = titulo;
      boton.setAttribute("aria-label", titulo);
      const texto = boton.querySelector(".texto-boton");
      if (texto) texto.textContent = apagado ? "Apagado" : "Encendido";
    }
  }

  // `guardarUltimaApk` fecha la copia al terminar el build (ultima-apk.js). Un fichero de fuente
  // del proyecto con mtime posterior no está en esa apk: «Usar última APK» ejecutaría la copia
  // vieja sin decirlo. `arbol()` da el mtime de OPFS, así que no hace falta leer todos los bytes.
  async function proyectoMasRecienteQueUltima(meta) {
    if (!meta || typeof meta.fecha !== "string") return null;
    const fecha = new Date(meta.fecha).getTime();
    if (!Number.isFinite(fecha)) return null;
    let arbol;
    try { arbol = await hospedador.arbol(); } catch (e) { return null; }
    if (!arbol || !Array.isArray(arbol.nodos)) return null;
    let hallado = null;
    for (const nodo of arbol.nodos) {
      if (!nodo || nodo.dir) continue;
      const ruta = String(nodo.ruta || "");
      // `build/` lo escribe el propio build y `/sdk` guarda la copia: no cuentan como cambios
      // del proyecto que la apk no vea.
      if (!ruta.startsWith("/proyecto/") || ruta.startsWith("/proyecto/build/")) continue;
      const mtime = Number(nodo.mtimeMs);
      if (!Number.isFinite(mtime) || mtime <= fecha) continue;
      if (!hallado || mtime > hallado.mtime) hallado = { ruta, mtime };
    }
    return hallado;
  }

  function textoApkVieja(reciente) {
    return "El proyecto cambió después de la última compilación (" + reciente.ruta +
      "): «Usar última APK» ejecutará la copia antigua, sin compilar esos cambios. " +
      "Pulsa Compilar para verlos.";
  }

  // El aviso se pone junto al botón en las dos superficies y no lo borra la línea de estado: tiene
  // que seguir visible después de que el preview pinte la pantalla con la apk antigua.
  function avisoApkVieja(texto) {
    for (const id of ["previa-usar-ultima", "vista-usar-ultima"]) {
      const boton = el(id);
      if (!boton || !boton.parentElement) continue;
      let aviso = boton.parentElement.querySelector('[data-aviso-apk-vieja="' + id + '"]');
      if (!aviso) {
        aviso = document.createElement("p");
        aviso.id = id.replace("-usar-ultima", "-aviso-apk-vieja");
        aviso.dataset.avisoApkVieja = id;
        aviso.setAttribute("role", "status");
        aviso.setAttribute("aria-live", "polite");
        // Los colores salen de las variables del tema: no se mete una paleta nueva en el panel.
        aviso.style.cssText = "margin:.4rem 0 0;padding:.4rem .55rem;border:1px solid var(--peligro);" +
          "border-radius:.35rem;background:var(--peligro-fondo);color:var(--peligro);" +
          "font-size:.85rem;line-height:1.35;";
        boton.parentElement.appendChild(aviso);
      }
      aviso.textContent = texto || "";
      aviso.hidden = !texto;
    }
  }

  async function actualizarUltima() {
    let hay = false;
    try {
      const ultima = await leerUltimaApk(hospedador);
      hay = ultima.hay;
      ultimaMeta = hay ? ultima.meta : null;
    } catch (e) {
      hay = false;
      ultimaMeta = null;
    }
    // El build publica la ficha antes de previsualizar: fijar aquí paquete y hash mantiene una
    // sola clave entre el preview del build, `abrirFicha` y «Usar última APK».
    if (hay && ultimaMeta && ultimaMeta.sha256) fijarIdentidadDeUltima(ultimaMeta);
    const reciente = await proyectoMasRecienteQueUltima(ultimaMeta);
    avisoApkVieja(hay && reciente ? textoApkVieja(reciente) : "");
    const fecha = fechaDeMeta(ultimaMeta);
    const hash = ultimaMeta && typeof ultimaMeta.sha256 === "string" && ultimaMeta.sha256
      ? ultimaMeta.sha256.slice(0, 12) : "";
    for (const id of ["previa-usar-ultima", "vista-usar-ultima"]) {
      const boton = el(id);
      if (!boton) continue;
      boton.textContent = hay ? "Usar última APK" : "Usar última APK · sin copia";
      boton.title = hay
        ? "Ejecutar el emulador con la apk guardada" + (fecha ? " el " + fecha : "") +
          (hash ? " (sha256 " + hash + "…)" : "") + ", sin compilar"
        : "Todavía no hay una copia: compila una vez y el build la guardará";
      boton.setAttribute("aria-label", boton.title);
    }
    return hay;
  }

  // Un `apkc preview` que falla no puede dejar en pantalla el modelo anterior: se borra el estado
  // del módulo, se limpia el canvas de Pantalla y se avisa al panel para que limpie también su
  // canvas y escriba el motivo en las dos líneas de estado. Sin esto, el fallo parecía una ejecución
  // correcta de otra apk.
  function fallarPreview(motivo) {
    mensajeVistaPrevia(motivo);
    mensajeEmulador(motivo);
  }

  async function ejecutarPreviewDe(ruta) {
    const fuente = ruta === RUTA_ULTIMA_APK ? "ultima"
      : ruta === RUTA_APK_SOLTADA ? "soltada" : "build";
    // un build o la última apk reemplazan el modelo: el resultado del arrastre anterior ya no vale
    cerrarProgresoApk();
    origenPrevia = fuente;
    try {
      await hospedador.cwd(carpeta);
      const rom = await rutaRomDePrevia();
      const r = await hospedador.ejecutar(argvDePrevia(guion, ruta, locale, permisosConcedidos, rom,
        caracteristicas, perfilSistema));
      recordarInstancias(r);
      const modelo = modeloDeSalida(r && r.consola);
      if (!modelo) {
        const lineas = String((r && (r.error || r.consola)) || "").trim().split("\n").filter(Boolean);
        const motivo = lineas.length ? lineas[lineas.length - 1].trim() : "";
        fallarPreview("apkc preview no devolvió un modelo legible" + (motivo ? ": " + motivo : "."));
        return null;
      }
      // La apk ejecutada ES la que respalda el modelo: reescribirla a `build/app.apk` cambiaba la
      // clave de permisos y el manifiesto leídos tras conceder un permiso a una apk instalada.
      apkActual = ruta;
      return pintarVistaPrevia(modelo);
    } catch (e) {
      fallarPreview("no se pudo leer la última apk: " + (e && e.message ? e.message : e));
      return null;
    } finally {
      origenPrevia = "build";
    }
  }

  // Cambia el idioma de la APP: no recompila ni reempaqueta, solo vuelve a lanzar `apkc preview`
  // sobre la misma apk con `--locale`. Se pierden los pulsos y lo tecleado, como en un reinicio.
  async function cambiarLocale(valor) {
    const selector = el("previa-idioma-app");
    if (!localeValido(valor)) {
      if (selector) selector.value = locale;
      mensajeEmulador("idioma no disponible");
      return null;
    }
    locale = valor;
    if (selector && selector.value !== valor) selector.value = valor;
    reiniciarGuion(false, "idioma");
    return ejecutarPreviewDe(apkActual);
  }

  // Cambia las características que ve PackageManager. Es una nueva ejecución desde onCreate, con
  // una lista explícita de nombres separada por comas en los controles del emulador.
  async function cambiarCaracteristicas(valor) {
    const nuevas = caracteristicasDeEntrada(valor);
    if (JSON.stringify(nuevas) === JSON.stringify(caracteristicas)) return null;
    caracteristicas = nuevas;
    for (const prefijo of ["previa", "vista"]) {
      const campo = el(prefijo + "-caracteristicas");
      if (campo) campo.value = caracteristicas.join(", ");
    }
    reiniciarGuion(false, "características del dispositivo");
    return ejecutarPreviewDe(apkActual);
  }

  // La barra de carga y el cierre de una apertura, compartidos por el arrastre y por el launcher.
  // El resultado se apunta siempre después de pintar, porque `pintarLog` repinta la lista.
  function prepararApertura(nombre) {
    const token = empezarProgresoApk("Abriendo " + nombre + "…");
    mensajeEmulador("Abriendo " + nombre + "…");
    registrarSoltada("Abriendo " + nombre + "…", "aviso");
    const fallar = async (texto) => {
      mensajeEmulador(texto);
      registrarSoltada(texto, "peligro");
      await terminarProgresoApk(token, texto, "error");
      return null;
    };
    return { token, fallar };
  }

  // Abre bytes de una apk en la zona aislada y ejecuta `apkc preview` sobre ellos, tal cual: sin
  // descomprimir a mano ni ejecutar nada del sistema. `registrarFicha` se usa al importar una APK
  // o convertir un AAB; el launcher abre una copia ya registrada y no reescribe el manifiesto.
  // Una apk válida sin `res/layout` se publica como frontera con el motivo de `preview`; no se
  // finge una pantalla vacía. Todo el camino deja rastro en el teléfono, el estado y el registro.
  async function abrirBytesApk(bytes, nombre, { registrarFicha = false, etiqueta = "APK soltado",
    token, fallar, paquetePermisos, hashPermisos } = {}) {
    if (!fallar) ({ token, fallar } = prepararApertura(nombre));
    const rechazo = mensajeApkRechazado(nombre, bytes);
    if (rechazo) return fallar(rechazo);
    let escrito;
    try {
      escrito = await hospedador.escribir(RUTA_APK_SOLTADA, bytes);
    } catch (e) {
      return fallar("no se pudo guardar " + nombre + " en la zona de prueba: " +
        (e && e.message ? e.message : e));
    }
    if (escrito && escrito.tipo === "error") {
      return fallar("no se pudo guardar " + nombre + ": " + escrito.error);
    }
    const hash = hashPermisos || await hashSha256(bytes);
    let metadata = null;
    if (registrarFicha) {
      // El parser de apkc lee el ZIP/AXML/resources.arsc con --sin-ejecutar: no carga classes.dex
      // ni llama a onCreate. Esa metadata sale de estos mismos bytes antes de registrarlos.
      let inspeccion;
      try {
        await hospedador.cwd(carpeta);
        inspeccion = await hospedador.ejecutar(["preview", "--sin-ejecutar", RUTA_APK_SOLTADA]);
      } catch (e) {
        return fallar("no se pudo validar la metadata de " + nombre + ": " +
          String((e && e.message) || e));
      }
      metadata = modeloDeSalida(inspeccion && inspeccion.consola);
      const ejecucionMetadata = metadata && metadata.ejecucion;
      const pasosMetadata = Number(ejecucionMetadata && ejecucionMetadata.pasos);
      // `--sin-ejecutar` conserva una ficha `ejecucion` de cero pasos para describir el modelo.
      // Solo se rechaza si el parser informa trabajo del dex; exigir ausencia del objeto hacía
      // imposible importar una APK válida aunque onCreate no hubiera corrido.
      const ejecutoDex = !!ejecucionMetadata &&
        (!Number.isSafeInteger(pasosMetadata) || pasosMetadata !== 0);
      if (!inspeccion || inspeccion.codigo !== 0 || !metadata || ejecutoDex ||
          !/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/.test(metadata.paquete || "") ||
          typeof metadata.nombre !== "string" || !metadata.nombre.trim()) {
        const detalle = String((inspeccion && (inspeccion.error || inspeccion.consola)) || "")
          .trim().split("\n").filter(Boolean).pop() || "metadata incompleta o parser sin --sin-ejecutar";
        return fallar("no se registró " + nombre + ": APK/metadata no válida (" + detalle + ")");
      }
      try {
        await registrar({ hospedador, sesion: sesionInstaladas, bytes, sha256: hash,
          modelo: metadata, archivo: nombre, conBloqueo: conBloqueoInstaladas,
          fecha: new Date().toISOString() });
        await guardarUltimaApkBytes(hospedador, bytes, {
          paquete: metadata.paquete, tipo: etiqueta, origen: "APK importada: " + nombre,
        });
        if (typeof document !== "undefined" && typeof CustomEvent === "function") {
          document.dispatchEvent(new CustomEvent(EVENTO_ULTIMA_APK));
        }
        if (typeof document !== "undefined" && typeof CustomEvent === "function") {
          document.dispatchEvent(new CustomEvent(EVENTO_INSTALADAS));
        }
      } catch (e) {
        return fallar("no se registró " + nombre + " antes de abrirlo: " +
          String((e && e.message) || e));
      }
    }
    // cargar un apk es como encender el emulador con otra fuente: se apaga el negro, se empieza una
    // ejecución nueva y los clics anteriores dejan de valer
    apagado = false;
    guardarClave(CLAVE_ENERGIA, "encendido");
    actualizarEnergiaBotones();
    reiniciarGuion(true, "apk soltada");
    rutaApkSoltada = RUTA_APK_SOLTADA;
    // La identidad se fija ANTES de la orden: la ficha trae paquete y hash verificados; un arrastre
    // aún no tiene paquete, pero el hash de sus bytes basta para no heredar la decisión de otra
    // app que pasó por la misma ruta de soltado. Hidratar aquí hace que `--permiso` viaje ya en
    // este lanzamiento, no en el modelo que llega después.
    fijarIdentidadPermisos(paquetePermisos, hash);
    hidratarPermisos();
    for (const superficie of SUPERFICIES) limpiarCanvas(el(superficie.canvasRender));
    mensajeEmulador("Abriendo " + nombre + "…");
    origenPrevia = "soltada";
    try {
      await hospedador.cwd(carpeta);
      const rom = await rutaRomDePrevia();
      const r = await hospedador.ejecutar(
        argvDePrevia(guion, RUTA_APK_SOLTADA, locale, permisosConcedidos, rom, caracteristicas, perfilSistema));
      recordarInstancias(r);
      const modelo = modeloDeSalida(r && r.consola);
      if (!modelo) {
        const lineas = String((r && (r.error || r.consola)) || "").trim().split("\n").filter(Boolean);
        const porque = lineas.length ? lineas[lineas.length - 1].trim() : "no devolvió un modelo legible";
        return fallar("no se pudo abrir " + nombre + ": " + porque);
      }
      const pintado = pintarVistaPrevia(modelo);
      // El arrastre aún no conocía el paquete y usó `sin-paquete|sha256`. En cuanto el primer modelo
      // lo publica, se migra la decisión a la clave canónica de la ficha de instaladas: si no, la
      // misma apk tendría dos claves y el permiso concedido no viajaría al abrirla desde el launcher.
      // La canónica puede existir ya (decisión tomada desde la ficha entre dos soltados): en ese
      // caso gana la más reciente por `fecha`, nunca la vieja del arrastre. La clave antigua solo
      // se borra después de verificar que la escritura canónica llegó a `localStorage`.
      if (!paquetePermisos && hash && modelo && modelo.paquete) {
        const antigua = identidadPermisos(null, hash);
        const canonica = fijarIdentidadPermisos(modelo.paquete, hash);
        if (canonica) {
          const actual = leerDecision(canonica);
          const migrada = leerDecision(antigua);
          const debeMigrar = !!migrada && (!actual ||
            String(migrada.fecha || "") > String(actual.fecha || ""));
          if (debeMigrar && guardarDecision(canonica, migrada.concedidos)) {
            const escrita = leerDecision(canonica);
            if (escrita && escrita.concedidos.join("|") === migrada.concedidos.join("|")) {
              borrarDecision(antigua);
            }
          }
        }
        hidratarPermisos();
      }
      const ejecucion = modelo.ejecucion;
      const frontera = ejecucion && ejecucion.error ? " · código no ejecutado: " + ejecucion.error : "";
      const resultado = etiqueta + " " + nombre + ": " + textoDelModelo(modelo) + frontera;
      mensajeVistaPreviaRender(resultado);
      registrarSoltada(resultado, "aviso");
      await terminarProgresoApk(token, resultado, "listo");
      return pintado;
    } catch (e) {
      return fallar("no se pudo abrir " + nombre + ": " + (e && e.message ? e.message : e));
    } finally {
      origenPrevia = "build";
    }
  }

  async function abrirApkSoltada(archivo) {
    if (!archivo) return null;
    const nombre = String(archivo.name || "el apk");
    const { token, fallar } = prepararApertura(nombre);
    let bytes;
    try {
      bytes = new Uint8Array(await archivo.arrayBuffer());
    } catch (e) {
      return fallar("no se pudo leer " + nombre + ": " + (e && e.message ? e.message : e));
    }
    return abrirBytesApk(bytes, nombre,
      { registrarFicha: true, etiqueta: "APK soltado", token, fallar });
  }

  function textoAAB(clave, valores = {}) {
    let texto = textoIdioma(clave);
    for (const [nombre, valor] of Object.entries(valores)) {
      texto = texto.replaceAll("{" + nombre + "}", String(valor));
    }
    return texto;
  }

  function sdkAABPorDefecto() {
    const campo = el("sdk-version");
    const sdk = Number.parseInt(campo && campo.value, 10);
    return Number.isInteger(sdk) && sdk > 0 ? sdk : 34;
  }

  function errorDeOrdenAAB(resultado, predeterminado) {
    const salida = String((resultado && (resultado.error || resultado.consola)) || "")
      .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").trim();
    const lineas = salida.split("\n").filter(Boolean);
    return lineas.length ? lineas[lineas.length - 1].trim() : predeterminado;
  }

  async function calcularPlanAAB(sdk) {
    const resultado = await hospedador.ejecutar([
      "aab-plan", "--sdk", String(sdk), RUTA_AAB_SOLTADO,
    ]);
    if (!resultado || resultado.codigo !== 0) {
      throw new Error(errorDeOrdenAAB(resultado, "aab-plan terminó sin código cero"));
    }
    const json = String(resultado.consola || "").split(/\r?\n/)
      .map((linea) => linea.trim()).find((linea) => linea.startsWith("{"));
    if (!json) throw new Error("aab-plan no devolvió el JSON del perfil");
    const plan = JSON.parse(json);
    if (plan.version !== 1 || plan.sdk !== sdk || !Array.isArray(plan.seleccionados) ||
      (plan.modulos !== null && plan.modulos !== undefined && !Array.isArray(plan.modulos))) {
      throw new Error("aab-plan devolvió una estructura desconocida");
    }
    if (!Array.isArray(plan.modulos)) plan.modulos = [];
    return plan;
  }

  function pintarPlanAAB(plan, previamenteMarcados) {
    const lista = el("aab-perfil-lista");
    const estado = el("aab-perfil-estado");
    const confirmar = el("aab-perfil-confirmar");
    if (!lista || !estado) return;
    lista.replaceChildren();
    if (plan.modulos.length === 0) {
      const vacio = document.createElement("p");
      vacio.className = "nota";
      vacio.textContent = textoAAB("aab.perfil.sin-modulos");
      lista.appendChild(vacio);
    }
    for (const modulo of plan.modulos) {
      const etiqueta = document.createElement("label");
      etiqueta.className = "aab-perfil-modulo";
      const opcionable = modulo.tipo === "feature" && modulo.entrega === "on-demand";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.disabled = !opcionable;
      check.checked = opcionable
        ? previamenteMarcados.has(modulo.nombre)
        : modulo.incluido === true;
      check.setAttribute("aria-label", modulo.nombre);
      if (opcionable) check.dataset.aabModulo = modulo.nombre;
      const texto = document.createElement("span");
      const nombre = document.createElement("span");
      nombre.className = "aab-perfil-modulo-nombre";
      nombre.textContent = modulo.nombre;
      const detalle = document.createElement("span");
      detalle.className = "aab-perfil-modulo-detalle";
      if (opcionable) {
        detalle.textContent = textoAAB("aab.modulo.on-demand");
      } else if (modulo.tipo === "asset pack") {
        detalle.textContent = textoAAB("aab.modulo.asset-pack");
      } else if (modulo.incluido) {
        detalle.textContent = textoAAB("aab.modulo.install-time");
      } else {
        detalle.textContent = textoAAB("aab.modulo.no-seleccionable", {
          motivo: modulo.motivo || modulo.entrega || "sin motivo",
        });
      }
      texto.append(nombre, detalle);
      etiqueta.append(check, texto);
      lista.appendChild(etiqueta);
    }
    const incluidos = plan.seleccionados.slice();
    for (const check of lista.querySelectorAll("[data-aab-modulo]:checked")) {
      if (!incluidos.includes(check.dataset.aabModulo)) incluidos.push(check.dataset.aabModulo);
    }
    estado.textContent = textoAAB("aab.perfil.resumen", {
      sdk: plan.sdk, modulos: incluidos.join(", ") || "base",
    });
    if (confirmar) confirmar.disabled = false;
  }

  function seleccionarPerfilAAB(planInicial) {
    const dialogo = el("aab-perfil-dialog");
    const api = el("aab-perfil-sdk");
    const lista = el("aab-perfil-lista");
    const estado = el("aab-perfil-estado");
    const confirmar = el("aab-perfil-confirmar");
    const cancelar = el("aab-perfil-cancelar");
    if (!dialogo || !api || !lista || typeof dialogo.showModal !== "function") {
      return Promise.resolve({ sdk: planInicial.sdk, incluir: [] });
    }
    api.value = String(planInicial.sdk);
    let plan = planInicial;
    let terminado = false;
    let calculando = false;
    const resolver = (resolve) => (seleccion) => {
      if (terminado) return;
      terminado = true;
      api.onchange = null;
      lista.onchange = null;
      if (confirmar) confirmar.onclick = null;
      if (cancelar) cancelar.onclick = null;
      dialogo.oncancel = null;
      dialogo.onclose = null;
      if (dialogo.open) dialogo.close();
      resolve(seleccion);
    };
    return new Promise((resolve) => {
      const terminar = resolver(resolve);
      const marcados = () => new Set(Array.from(
        lista.querySelectorAll("[data-aab-modulo]:checked"), (check) => check.dataset.aabModulo));
      pintarPlanAAB(plan, new Set());
      lista.onchange = () => pintarPlanAAB(plan, marcados());
      api.onchange = async () => {
        const sdk = Number.parseInt(api.value, 10);
        if (!Number.isInteger(sdk) || calculando) return;
        calculando = true;
        const conservar = marcados();
        if (confirmar) confirmar.disabled = true;
        if (estado) estado.textContent = textoAAB("aab.perfil.cargando", { sdk });
        try {
          plan = await calcularPlanAAB(sdk);
          pintarPlanAAB(plan, conservar);
        } catch (error) {
          if (estado) estado.textContent = textoAAB("aab.perfil.error", {
            sdk, error: String((error && error.message) || error),
          });
        } finally {
          calculando = false;
        }
      };
      if (confirmar) confirmar.onclick = () => {
        if (calculando || confirmar.disabled) return;
        terminar({ sdk: plan.sdk, incluir: Array.from(marcados()) });
      };
      if (cancelar) cancelar.onclick = () => terminar(null);
      dialogo.oncancel = (evento) => { evento.preventDefault(); terminar(null); };
      dialogo.onclose = () => terminar(null);
      dialogo.showModal();
    });
  }

  async function abrirAABSoltado(archivo, perfilElegido = null) {
    if (!archivo) return null;
    const nombre = String(archivo.name || "el AAB");
    const { token, fallar } = prepararApertura(nombre);
    if (Number(archivo.size) > 512 * 1024 * 1024) {
      return fallar("no se convirtió " + nombre + ": supera el límite de 512 MiB para la conversión en el navegador");
    }
    try {
      const bytes = new Uint8Array(await archivo.arrayBuffer());
      const escrito = await hospedador.escribir(RUTA_AAB_SOLTADO, bytes);
      if (escrito && escrito.tipo === "error") {
        return fallar("no se pudo guardar " + nombre + ": " + escrito.error);
      }
      await hospedador.cwd(carpeta);
      await hospedador.limpiar(RUTA_APK_DE_AAB);
      const sdkInicial = perfilElegido && Number.isInteger(Number(perfilElegido.sdk))
        ? Number(perfilElegido.sdk) : sdkAABPorDefecto();
      mensajeEmulador("Calculando módulos de " + nombre + " para API " + sdkInicial + "…");
      let planInicial;
      try {
        planInicial = await calcularPlanAAB(sdkInicial);
      } catch (e) {
        return fallar("no se pudo planificar " + nombre + ": " + String((e && e.message) || e));
      }
      const perfil = perfilElegido
        ? { sdk: sdkInicial, incluir: Array.isArray(perfilElegido.incluir) ? perfilElegido.incluir : [] }
        : await seleccionarPerfilAAB(planInicial);
      if (!perfil) {
        mensajeEmulador("Conversión de " + nombre + " cancelada");
        registrarSoltada("Conversión cancelada", "aviso");
        cerrarProgresoApk();
        return null;
      }
      const argv = ["aab-apk", "--sdk", String(perfil.sdk)];
      const incluir = perfil.incluir.filter((modulo) => typeof modulo === "string" && modulo !== "base");
      if (incluir.length) argv.push("--incluir", incluir.join(","));
      argv.push("-o", RUTA_APK_DE_AAB, RUTA_AAB_SOLTADO);
      mensajeEmulador("Convirtiendo " + nombre + " para API " + perfil.sdk + " en Go…");
      registrarSoltada("AAB → APK: SDK " + perfil.sdk + "; módulos " +
        (incluir.length ? incluir.join(", ") : "install-time"), "aviso");
      const r = await hospedador.ejecutar(argv);
      if (!r || r.codigo !== 0) {
        const lineas = String((r && (r.error || r.consola)) || "").replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")
          .trim().split("\n").filter(Boolean);
        const porque = lineas.length ? lineas[lineas.length - 1].trim() : "la conversión Go terminó sin código cero";
        return fallar("no se pudo convertir " + nombre + ": " + porque);
      }
      const respuesta = await hospedador.leer(RUTA_APK_DE_AAB);
      if (respuesta && respuesta.tipo === "error") {
        return fallar("la conversión terminó, pero no se pudo leer el APK: " + respuesta.error);
      }
      const apk = respuesta && respuesta.bytes !== undefined ? respuesta.bytes : respuesta;
      if (!apk || !apk.length) return fallar("la conversión terminó sin producir un APK");
      return abrirBytesApk(apk instanceof Uint8Array ? apk : new Uint8Array(apk), nombre,
        { token, fallar, etiqueta: "AAB convertido (APK monolítica)", registrarFicha: true });
    } catch (e) {
      return fallar("no se pudo convertir " + nombre + ": " + String((e && e.message) || e));
    }
  }

  // Abre una ficha del launcher: lee la copia de OPFS y vuelve a medir el SHA-256 en la página
  // antes de tocar la zona de prueba. Un cambio en los bytes bloquea la apertura sin reescribir
  // el manifiesto ni pintar una pantalla falsa. El fallo se dice también en el marco del teléfono.
  async function abrirFicha(ficha) {
    const nombre = String((ficha && (ficha.nombre || ficha.paquete)) || "app instalada");
    if (!ficha || typeof ficha.ruta !== "string") {
      fallarPreview("ficha de app sin ruta en el registro");
      return null;
    }
    const preparado = prepararApertura(nombre);
    const fallar = async (texto) => {
      fallarPreview(texto);
      return preparado.fallar(texto);
    };
    let respuesta;
    try {
      respuesta = await hospedador.leer(ficha.ruta);
    } catch (e) {
      return fallar("no se pudo leer la apk registrada: " + String((e && e.message) || e));
    }
    if (respuesta && respuesta.tipo === "error") {
      return fallar("no se pudo leer la apk registrada: " + respuesta.error);
    }
    const leidos = respuesta && respuesta.bytes !== undefined ? respuesta.bytes : respuesta;
    if (!leidos || !leidos.length) return fallar("la ruta registrada no tiene APK");
    const bytes = leidos instanceof Uint8Array ? leidos : new Uint8Array(leidos);
    const esperado = String(ficha.sha256 || "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(esperado)) return fallar("sin hash verificable en la ficha");
    const medido = await hashSha256(bytes);
    if (medido !== esperado) {
      return fallar("hash distinto: la apk registrada cambió y no se reescribe nada");
    }
    return abrirBytesApk(bytes, nombre,
      { registrarFicha: false, etiqueta: "APK de instaladas", token: preparado.token, fallar,
        paquetePermisos: ficha.paquete, hashPermisos: medido });
  }

  // Enciende desde la copia estable. Si no hay copia no compila por su cuenta: lo dice y se queda
  // apagado, que es más honesto que inventar una pantalla.
  async function encenderDesdeUltima({ apagarSiNoHay = false } = {}) {
    let ultima;
    try {
      ultima = await leerUltimaApk(hospedador);
    } catch (e) {
      ultima = { hay: false, meta: null, bytes: 0 };
    }
    ultimaMeta = ultima.hay ? ultima.meta : null;
    if (!ultima.hay) {
      if (apagarSiNoHay) {
        apagado = true;
        guardarClave(CLAVE_ENERGIA, "apagado");
        actualizarEnergiaBotones();
        pintarRender();
      }
      mensajeEmulador(MENSAJE_SIN_ULTIMA);
      return null;
    }
    apagado = false;
    guardarClave(CLAVE_ENERGIA, "encendido");
    actualizarEnergiaBotones();
    reiniciarGuion(true, "última apk");
    limpiarLog("Encendiendo desde la última APK guardada…");
    mensajeEmulador("Encendiendo desde la última APK guardada…");
    // La ficha de la copia estable trae paquete y SHA-256. Fijar la identidad e hidratar ANTES de
    // la orden es lo que hace que «Usar última APK» arranque con `--permiso` después de recargar:
    // la hidratación que llega con el modelo es demasiado tarde para el primer lanzamiento. Con
    // `meta: null` (ficha ilegible) se deja la identidad anterior: ni hidratación ajena ni clave
    // compartida `sin-paquete|sin-hash`.
    if (fijarIdentidadDeUltima(ultima.meta)) hidratarPermisos();
    // Avisar también al ejecutar: el proyecto puede haber cambiado desde que se actualizó el botón.
    // No se compila automáticamente: el contrato del botón sigue siendo «sin compilar».
    const reciente = await proyectoMasRecienteQueUltima(ultima.meta);
    if (reciente) {
      const aviso = textoApkVieja(reciente);
      avisoApkVieja(aviso);
      mensajeEmulador(aviso);
    }
    return ejecutarPreviewDe(RUTA_ULTIMA_APK);
  }

  async function aplicarEnergia(encendido, persistir = true) {
    apagado = !encendido;
    if (persistir) guardarClave(CLAVE_ENERGIA, apagado ? "apagado" : "encendido");
    actualizarEnergiaBotones();
    if (apagado) {
      // apagar no ejecuta ni borra la última apk: solo deja el lienzo en negro. El campo de texto
      // se cierra y lo tecleado deja de valer, como el foco de un dispositivo que se apaga.
      bombeoReloj.detener();
      cerrarCampoTexto(false);
      textosEscritos.clear();
      cerrarProgresoApk();
      mensajeEmulador(MENSAJE_APAGADO);
      pintarRender();
      return null;
    }
    return encenderDesdeUltima({ apagarSiNoHay: true });
  }

  // Reiniciar es el ciclo del DISPOSITIVO: se limpia la pantalla y el registro y se vuelve a
  // ejecutar desde `onCreate`. No es `--recrear`, que gira la actividad conservando su Bundle.
  async function reiniciarEmulador() {
    let ultima;
    try {
      ultima = await leerUltimaApk(hospedador);
    } catch (e) {
      ultima = { hay: false, meta: null, bytes: 0 };
    }
    ultimaMeta = ultima.hay ? ultima.meta : null;
    if (!ultima.hay) {
      mensajeEmulador(MENSAJE_SIN_ULTIMA);
      return null;
    }
    apagado = false;
    guardarClave(CLAVE_ENERGIA, "encendido");
    actualizarEnergiaBotones();
    reiniciarGuion(false, "reinicio");
    apkActual = RUTA_ULTIMA_APK;
    limpiarLog("Reiniciando el emulador desde onCreate…");
    for (const superficie of SUPERFICIES) limpiarCanvas(el(superficie.canvasRender));
    mensajeEmulador("Reiniciando el emulador desde onCreate…");
    // Igual que al encender: la decisión se lee antes de la orden, con la identidad de la ficha.
    // Sin ficha verificable no se fija nada, para no heredar la decisión de otra apk.
    if (fijarIdentidadDeUltima(ultima.meta)) hidratarPermisos();
    return ejecutarPreviewDe(RUTA_ULTIMA_APK);
  }

  function presetDe(ancho, alto) {
    for (const [clave, valor] of Object.entries(PANTALLAS)) {
      if (valor.ancho === ancho && valor.alto === alto) return clave;
    }
    return "personalizado";
  }

  function aplicarPantalla(datos, persistir = true) {
    const ancho = Math.max(200, Math.min(1600, Math.round(Number(datos && datos.ancho) || PANTALLA_POR_DEFECTO.ancho)));
    const alto = Math.max(240, Math.min(2000, Math.round(Number(datos && datos.alto) || PANTALLA_POR_DEFECTO.alto)));
    pantalla = { ancho, alto };
    if (persistir) guardarPantalla();
    const preset = presetDe(ancho, alto);
    for (const [idSelect, idPersonalizada, idAncho, idAlto] of [
      ["previa-pantalla-tamano", "previa-pantalla-personalizada", "previa-pantalla-ancho", "previa-pantalla-alto"],
      ["vista-pantalla-tamano", "vista-pantalla-personalizada", "vista-pantalla-ancho", "vista-pantalla-alto"],
    ]) {
      const select = el(idSelect);
      if (select) select.value = preset;
      const personalizada = el(idPersonalizada);
      if (personalizada) personalizada.hidden = preset !== "personalizado";
      const campoAncho = el(idAncho);
      if (campoAncho && document.activeElement !== campoAncho) campoAncho.value = String(ancho);
      const campoAlto = el(idAlto);
      if (campoAlto && document.activeElement !== campoAlto) campoAlto.value = String(alto);
    }
    ajustarPantallas();
    // mismo modelo, otro lienzo: se repinta sin lanzar `apkc preview`
    pintarRender();
  }

  // --- modo teléfono: Fullscreen API + fallback por clase + teclado virtual -----------------
  // `requestFullscreen` solo se puede pedir dentro del gesto del usuario, por eso se llama desde
  // el manejador del botón (a través de `aplicarCompleta`) y nunca desde un observer. Si el navegador
  // no lo ofrece o lo rechaza, la clase `.modo-telefono` ya dejó el canvas a pantalla completa.
  function pedirFullscreen() {
    const raiz = typeof document !== "undefined" ? document.documentElement : null;
    if (!raiz || typeof raiz.requestFullscreen !== "function") return;
    if (typeof document !== "undefined" && document.fullscreenElement) return;
    try {
      const promesa = raiz.requestFullscreen();
      if (promesa && typeof promesa.catch === "function") promesa.catch(() => {});
    } catch (_) { /* el fallback por clase ya está activo */ }
  }

  function salirFullscreen() {
    if (typeof document === "undefined" || !document.fullscreenElement) return;
    if (typeof document.exitFullscreen !== "function") return;
    try {
      const promesa = document.exitFullscreen();
      if (promesa && typeof promesa.catch === "function") promesa.catch(() => {});
    } catch (_) { /* la clase se quita igual */ }
  }

  function alinearTelefono() {
    if (!telefono.activo || typeof document === "undefined" || !document.documentElement) return;
    const raiz = document.documentElement;
    if (!telefono.vv) { raiz.style.removeProperty("--telefono-alto-vv"); return; }
    // con `interactive-widget=resizes-content` el viewport visible es el área libre real: al abrir
    // el teclado se encoge y el canvas se reencaja sobre ella, sin quedar tapado ni recortado.
    raiz.style.setProperty("--telefono-alto-vv", Math.max(1, Math.round(telefono.vv.height)) + "px");
  }

  function activarTelefono(superficie) {
    if (typeof document === "undefined" || !document.documentElement) return;
    // modo teléfono es el emulador: si estaba delante la otra pestaña, se trae esta
    const modo = el(superficie === "panel" ? "previa-modo-emulador" : "vista-modo-emulador");
    if (modo && modo.getAttribute("aria-selected") !== "true") modo.click();
    telefono.activo = true;
    telefono.superficie = superficie;
    document.documentElement.dataset.telSuperficie = superficie;
    // se guarda antes de que la clase oculte los controles: es el destino del foco al salir
    telefono.foco = typeof document !== "undefined" && document.activeElement
      ? document.activeElement : null;
    document.documentElement.classList.add("modo-telefono");
    const barra = el("telefono-barra");
    if (barra) barra.hidden = false;
    const titulo = el("telefono-barra-titulo");
    if (titulo) titulo.textContent = superficie === "panel" ? "Modo teléfono · emulador" : "Modo teléfono · Pantalla";
    alinearTelefono();
    pedirFullscreen();
  }

  function desactivarTelefono(superficie) {
    if (telefono.superficie && telefono.superficie !== superficie) return;
    telefono.activo = false;
    telefono.superficie = null;
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.classList.remove("modo-telefono");
      delete document.documentElement.dataset.telSuperficie;
      document.documentElement.style.removeProperty("--telefono-alto-vv");
    }
    const barra = el("telefono-barra");
    if (barra) barra.hidden = true;
    salirFullscreen();
    // WCAG 2.4.3/2.4.7: tras mostrar los controles, el foco vuelve al botón que abrió el modo
    const objetivo = telefono.foco;
    telefono.foco = null;
    if (objetivo && typeof objetivo.focus === "function" && typeof document !== "undefined" &&
        document.documentElement && document.documentElement.contains(objetivo)) {
      objetivo.focus();
    }
  }

  function aplicarCompleta(superficie, valor) {
    completa[superficie] = !!valor;
    const contenedor = superficie === "panel" ? el("previa-render") : el("vista-cuerpo");
    if (contenedor) contenedor.classList.toggle("pantalla-completa", completa[superficie]);
    const entrar = el(superficie === "panel" ? "previa-pantalla-completa" : "vista-pantalla-completa");
    const salir = el(superficie === "panel" ? "previa-salir-completa" : "vista-salir-completa");
    if (entrar) entrar.hidden = completa[superficie];
    if (salir) salir.hidden = !completa[superficie];
    if (completa[superficie]) activarTelefono(superficie);
    else desactivarTelefono(superficie);
    const ajustar = () => { alinearTelefono(); ajustarPantallas(); pintarRender(); };
    // se ajusta ya (leer clientWidth fuerza el layout con la clase puesta) y otra vez en el
    // siguiente cuadro por si el navegador termina de medir la superficie fija
    ajustar();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(ajustar);
  }

  function aplicarInspector(superficie, abierto, persistir = true) {
    inspectorAbierto[superficie] = !!abierto;
    // abrir o cerrar la capa es un gesto de la consola: no puede reescalar el lienzo
    if (persistir) pausarAjusteCanvas();
    const contenedor = superficie === "panel" ? el("previa-inspector") : el("marco-vista-lado");
    const abrir = el(superficie === "panel" ? "previa-inspector-abrir" : "vista-inspector-abrir");
    if (contenedor) contenedor.hidden = !abierto;
    if (abrir) abrir.hidden = !!abierto;
    // al reabrir una capa se reaplica su modo: pudo cambiar el tamaño de la ventana mientras estaba
    // cerrada, y su posición libre tiene que seguir dentro de los bordes. Si se cerró plegada,
    // reabrirla la despliega: el botón dice «Registro y consola», no «pastilla».
    if (abierto) {
      const estado = FLOTANTES[superficie].estado;
      if (estado.modo === MODO_MINIMIZADO) {
        estado.modo = estado.anterior === MODO_ACOPLADO ? MODO_ACOPLADO : MODO_LIBRE;
      }
      aplicarModoFlotante(superficie, false);
    }
    if (persistir) {
      guardarClave(superficie === "panel" ? CLAVE_INSPECTOR_PANEL : CLAVE_INSPECTOR_VISTA,
        abierto ? "1" : "0");
    }
  }

  // Arrastre de una capa desprendida. Se mueve por toda la ventana (coordenadas de viewport, no
  // del padre) y se acota a sus bordes; arrastrar una acoplada la desprende sin saltar. El gesto
  // empieza solo en el asa: el resto de la cabecera deja pasar el clic al canvas que hay debajo.
  // No reordena ni recrea nada: el modelo, la sección activa y el scroll se conservan.
  function conectarFlotante(nombre) {
    const f = FLOTANTES[nombre];
    const estado = f.estado;
    const contenedor = f.contenedor();
    if (!contenedor) return;
    conectarEnfoqueFlotante(nombre, contenedor);
    const asa = el(f.ids.asidero);
    if (!asa) return;
    const cabecera = contenedor.querySelector(".previa-inspector-cab");
    let mover = null;

    const restaurar = () => {
      estado.modo = estado.anterior === MODO_ACOPLADO ? MODO_ACOPLADO : MODO_LIBRE;
      pausarAjusteCanvas();
      aplicarModoFlotante(nombre, true);
    };
    const minimizar = () => {
      if (estado.modo === MODO_MINIMIZADO) { restaurar(); return; }
      estado.anterior = estado.modo;
      estado.modo = MODO_MINIMIZADO;
      pausarAjusteCanvas();
      aplicarModoFlotante(nombre, true);
    };
    // El mismo botón es reversible: si la capa ya está en ese borde, vuelve a flotar. El botón
    // «Soltar» hace lo mismo sin necesidad de acordarse de dónde estaba acoplada.
    const acoplar = (borde) => {
      // cualquier botón de la cabecera trae la capa al frente, no solo el asa: si no, la capa
      // recién tocada queda detrás de otra y el usuario ve el efecto debajo de la otra ventana
      traerAlFrente(nombre);
      if (estado.modo === MODO_ACOPLADO && estado.borde === borde) {
        aplicarModoFlotantePorModo(nombre, MODO_LIBRE);
      } else {
        aplicarModoFlotantePorModo(nombre, MODO_ACOPLADO, borde);
      }
    };

    asa.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (estado.modo === MODO_MINIMIZADO) return;
      // agarrar el asa trae la capa al frente: sube `--z` sin cambiar las capas del modo editar ni
      // los diálogos, y el nuevo valor se persiste con el resto de la preferencia al soltar
      traerAlFrente(nombre);
      const caja = contenedor.getBoundingClientRect();
      if (estado.modo === MODO_ACOPLADO) {
        // se queda donde estaba y pasa a libre: el primer movimiento no da un salto
        estado.modo = MODO_LIBRE;
        estado.x = Math.round(caja.left);
        estado.y = Math.round(caja.top);
        aplicarModoFlotante(nombre, false);
      }
      mover = {
        x: e.clientX, y: e.clientY,
        left: caja.left, top: caja.top,
        ancho: caja.width, alto: caja.height,
      };
      try { asa.setPointerCapture(e.pointerId); } catch (err) { /* puntero sintético */ }
      e.preventDefault();
    });

    document.addEventListener("pointermove", (e) => {
      if (!mover) return;
      // mover la capa es un gesto: tampoco puede reescalar el lienzo mientras se arrastra
      pausarAjusteCanvas();
      const medidas = ventana();
      estado.x = Math.round(acotar(mover.left + e.clientX - mover.x, 0,
        Math.max(0, medidas.ancho - mover.ancho)));
      estado.y = Math.round(acotar(mover.top + e.clientY - mover.y, 0,
        Math.max(0, medidas.alto - mover.alto)));
      contenedor.style.left = estado.x + "px";
      contenedor.style.top = estado.y + "px";
      contenedor.style.right = "auto";
      contenedor.style.bottom = "auto";
      e.preventDefault();
    });

    const soltar = () => {
      if (!mover) return;
      mover = null;
      pausarAjusteCanvas();
      aplicarModoFlotante(nombre, true);
    };
    document.addEventListener("pointerup", soltar);
    document.addEventListener("pointercancel", soltar);

    // con la pastilla, un clic en la cabecera la despliega: el hueco, el título y el asa; los demás
    // botones conservan su acción
    if (cabecera) {
      cabecera.addEventListener("click", (e) => {
        if (estado.modo !== MODO_MINIMIZADO) return;
        const boton = e.target && typeof e.target.closest === "function" ? e.target.closest("button") : null;
        if (boton && boton !== asa) return;
        traerAlFrente(nombre);
        restaurar();
      });
    }

    const botonMinimizar = el(f.ids.minimizar);
    if (botonMinimizar) {
      botonMinimizar.addEventListener("click", () => {
        traerAlFrente(nombre);
        if (estado.modo === MODO_MINIMIZADO) restaurar(); else minimizar();
      });
    }
    for (const borde of BORDES) {
      const boton = el(f.ids[borde]);
      if (boton) boton.addEventListener("click", () => acoplar(borde));
    }
    const botonSoltar = el(f.ids.soltar);
    if (botonSoltar) {
      botonSoltar.addEventListener("click", () => {
        traerAlFrente(nombre);
        aplicarModoFlotantePorModo(nombre, MODO_LIBRE);
      });
    }

    // el asa es un botón focalizable: con el teclado también se trae al frente y se desplaza la
    // capa, igual que con el puntero. Las flechas mueven 16 px y Enter/Espacio solo la elevan.
    asa.addEventListener("keydown", (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || typeof e.key !== "string") return;
      if (!["Enter", " ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
      traerAlFrente(nombre);
      const paso = 16;
      const dx = e.key === "ArrowRight" ? paso : e.key === "ArrowLeft" ? -paso : 0;
      const dy = e.key === "ArrowDown" ? paso : e.key === "ArrowUp" ? -paso : 0;
      if (dx || dy) {
        const medidas = ventana();
        estado.x = Math.round(acotar((Number.isFinite(estado.x) ? estado.x : 0) + dx, 0,
          Math.max(0, medidas.ancho - f.ancho())));
        estado.y = Math.round(acotar((Number.isFinite(estado.y) ? estado.y : 0) + dy, 0,
          Math.max(0, medidas.alto - altoLibreFlotante(nombre))));
        aplicarModoFlotante(nombre, true);
      }
      e.preventDefault();
    });

    // la primera carga también cuenta como gesto: la capa recién pintada nace con su `--z` en la
    // banda 40-59 en vez de quedar en el z base de quien la tenga debajo
    if (!contenedor.dataset.zInicial) {
      contenedor.dataset.zInicial = "1";
      traerAlFrente(nombre);
    }

    // al cambiar el tamaño de la ventana, la capa libre se recorta a los bordes nuevos
    if (typeof window !== "undefined") {
      window.addEventListener("resize", () => aplicarModoFlotante(nombre, false));
    }
  }

  function conectarControles() {
    for (const superficie of ["panel", "vista"]) {
      const prefijo = superficie === "panel" ? "previa" : "vista";
      const energia = el(prefijo + "-energia");
      if (energia) energia.addEventListener("click", () => aplicarEnergia(apagado));
      const reiniciar = el(prefijo + "-reiniciar");
      if (reiniciar) reiniciar.addEventListener("click", () => reiniciarEmulador());
      const ultima = el(prefijo + "-usar-ultima");
      if (ultima) ultima.addEventListener("click", () => encenderDesdeUltima());
      const idioma = el(prefijo + "-idioma-app");
      if (idioma) idioma.addEventListener("change", () => { void cambiarLocale(idioma.value); });
      const funciones = el(prefijo + "-caracteristicas");
      if (funciones) funciones.addEventListener("change", () => {
        void cambiarCaracteristicas(funciones.value);
      });
      const select = el(prefijo + "-pantalla-tamano");
      if (select) select.addEventListener("change", () => {
        if (select.value === "personalizado") {
          // mostrar los dos campos no cambia el lienzo ni el modelo; solo deja editar el tamaño
          for (const pref of ["previa", "vista"]) {
            const otro = el(pref + "-pantalla-tamano");
            if (otro) otro.value = "personalizado";
            const campos = el(pref + "-pantalla-personalizada");
            if (campos) campos.hidden = false;
          }
          return;
        }
        const preset = PANTALLAS[select.value];
        if (preset) aplicarPantalla(preset, true);
      });
      for (const eje of ["ancho", "alto"]) {
        const campo = el(prefijo + "-pantalla-" + eje);
        if (!campo) continue;
        campo.addEventListener("change", () => {
          const ancho = Number(el(prefijo + "-pantalla-ancho")?.value) || pantalla.ancho;
          const alto = Number(el(prefijo + "-pantalla-alto")?.value) || pantalla.alto;
          aplicarPantalla({ ancho, alto }, true);
        });
      }
      const entrar = el(prefijo + "-pantalla-completa");
      if (entrar) entrar.addEventListener("click", () => aplicarCompleta(superficie, true));
      const salir = el(prefijo + "-salir-completa");
      if (salir) salir.addEventListener("click", () => aplicarCompleta(superficie, false));
      const cerrar = el(prefijo + "-inspector-cerrar");
      if (cerrar) cerrar.addEventListener("click", () => aplicarInspector(superficie, false));
      const abrir = el(prefijo + "-inspector-abrir");
      if (abrir) abrir.addEventListener("click", () => aplicarInspector(superficie, true));
    }
    conectarFlotante("panel");
    conectarFlotante("vista");

    // Modo teléfono: botón explícito de entrada, salida con Esc/botón y una acción. La barra es
    // única para las dos superficies y solo se muestra con la clase `.modo-telefono` puesta.
    const entrarTelefono = el("modo-telefono");
    if (entrarTelefono) entrarTelefono.addEventListener("click", () => aplicarCompleta("vista", true));
    const salirTelefono = el("telefono-salir");
    if (salirTelefono) salirTelefono.addEventListener("click", () => {
      if (telefono.superficie) aplicarCompleta(telefono.superficie, false);
    });
    const accionTelefono = el("telefono-accion");
    if (accionTelefono) accionTelefono.addEventListener("click", () => reiniciarEmulador());

    // El teclado virtual encoge el viewport visible: el canvas se reencaja sobre el área libre
    // en vez de quedar tapado. `interactive-widget=resizes-content` hace que `dvh` también siga
    // al teclado; esta variable afina el centro del dibujo con la medida real del viewport.
    if (typeof window !== "undefined" && window.visualViewport) {
      telefono.vv = window.visualViewport;
      const alinear = () => {
        if (!telefono.activo) return;
        alinearTelefono();
        pintarRender();
      };
      if (typeof telefono.vv.addEventListener === "function") {
        telefono.vv.addEventListener("resize", alinear);
        telefono.vv.addEventListener("scroll", alinear);
      }
    }
    // Salir del fullscreen nativo con Esc debe cerrar también el modo por clase. Y Esc dentro del
    // modo cierra el teléfono, salvo que se esté escribiendo en un campo (ese Esc es del campo).
    if (typeof document !== "undefined") {
      document.addEventListener("fullscreenchange", () => {
        if (!document.fullscreenElement && telefono.activo && telefono.superficie) {
          // el Esc que cierra el teclado de un campo también dispara fullscreenchange: ese Esc es
          // del campo, no del modo (misma guardia que el manejador de `keydown`)
          if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
          aplicarCompleta(telefono.superficie, false);
        }
      });
      document.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || !telefono.activo || !telefono.superficie || e.defaultPrevented) return;
        const destino = e.target;
        if (destino && typeof destino.tagName === "string" &&
            /^(INPUT|TEXTAREA|SELECT)$/.test(destino.tagName)) return;
        e.preventDefault();
        aplicarCompleta(telefono.superficie, false);
      });
    }

    // una pantalla completa no puede sobrevivir a cambiar de vista: taparía la vista nueva
    if (typeof MutationObserver === "function" && document.body) {
      new MutationObserver(() => {
        const vista = document.body.dataset.vista;
        if (vista !== "pestana" && completa.panel) aplicarCompleta("panel", false);
        if (vista !== "vista" && completa.vista) aplicarCompleta("vista", false);
      }).observe(document.body, { attributes: true, attributeFilter: ["data-vista"] });
    }
    document.addEventListener(EVENTO_ULTIMA_APK, () => { actualizarUltima(); });
  }

  // --- la entrada de texto del emulador -----------------------------------------------------
  // El EditText del canvas no es un elemento editable: es un rectángulo dibujado. Para que el
  // teclado del dispositivo funcione se abre un `<input>` real, oculto el resto del tiempo, sobre
  // la caja del nodo. Lo que teclea el usuario NO toca el XML: es estado de la ejecución y se
  // entrega a `apkc preview` con `--escribir`, que también lo publica en `textoDinamico`.
  // Geometría publicada por el pintor. `rectsEscalados` da rects SIN la banda de decoración del
  // sistema, pero `pintarModelo` traslada todo el dibujo `decor.arriba` píxeles hacia abajo: el
  // `<input>` y el hit-test tenían que usar la misma caja que se ve, no la del marco crudo.
  function publicarGeometriaPintada(canvas, pintado) {
    if (!canvas || !pintado || !(pintado.ancho > 0) || !(pintado.alto > 0)) return;
    canvas.__espacio = { ancho: pintado.ancho, alto: pintado.alto };
    canvas.__bajada = pintado.decor && Number.isFinite(pintado.decor.arriba) ? pintado.decor.arriba : 0;
    canvas.__decorAbajo = pintado.decor && Number.isFinite(pintado.decor.abajo) ? pintado.decor.abajo : 0;
    canvas.__modeloPintado = pintado.modelo || null;
  }

  function bajadaDe(canvas) {
    return canvas && Number.isFinite(canvas.__bajada) ? canvas.__bajada : 0;
  }

  function rectDeIdRef(canvas, idRef) {
    if (!canvas || !idRef) return null;
    const espacio = canvas.__espacio || { ancho: 0, alto: 0 };
    if (!(espacio.ancho > 0) || !(espacio.alto > 0)) return null;
    const modelo = canvas.__modeloPintado || modeloDelEmulador();
    if (!modelo) return null;
    const r = rectsEscalados(modelo, espacio.ancho, espacio.alto, null,
      desplazamientoDe(canvas), espacio.desplazamientoX || 0).find((x) => x.idRef === idRef);
    if (!r) return null;
    const bajada = bajadaDe(canvas);
    return bajada ? { ...r, y: r.y + bajada } : r;
  }

  // El texto con el que se abre el campo: lo ya tecleado en esta ejecución, o el texto del EditText
  // que entregó el rect. Se lee del MISMO modelo escalado que se pintó (el del emulador), no del
  // modelo dibujado, y se exige que el nodo sea editable y coincida con el tipo y el id del rect.
  function textoInicialDe(canvas, rect) {
    if (!rect || !rect.idRef) return "";
    if (textosEscritos.has(rect.idRef)) return textosEscritos.get(rect.idRef);
    // El MISMO modelo con el que se pintó el rect y se abrió el campo: si se releyera el crudo,
    // un nodo transitorio de `modeloConEjecucion` podría no coincidir con el rect tocado.
    const modelo = (canvas && canvas.__modeloPintado) || modeloDelEmulador();
    for (const { nodo } of nodosAplanados(modelo)) {
      if (!nodo || nodo.idRef !== rect.idRef || !esEditableTexto(nodo.tipo)) continue;
      if (rect.tipo && nodo.tipo !== rect.tipo) continue;
      if (rect.id && nodo.id !== rect.id) continue;
      return textoEditableDe(rect, nodo);
    }
    return "";
  }

  function colocarCampoTexto() {
    if (!campoTexto || !focoTexto || campoTexto.hidden) return;
    const { canvas, idRef } = focoTexto;
    const r = rectDeIdRef(canvas, idRef);
    if (!r) { cerrarCampoTexto(); return; }
    const espacio = canvas.__espacio || { ancho: 0, alto: 0 };
    const caja = typeof canvas.getBoundingClientRect === "function"
      ? canvas.getBoundingClientRect() : null;
    if (!caja || !(caja.width > 0) || !(caja.height > 0)) return;
    const sx = caja.width / espacio.ancho;
    const sy = caja.height / espacio.alto;
    const modelo = canvas.__modeloPintado || modeloDelEmulador();
    const escala = escalaPara(modelo, espacio.ancho, espacio.alto).escala || 1;
    const rect = { x: caja.left + r.x * sx, y: caja.top + r.y * sy,
      ancho: r.ancho * sx, alto: r.alto * sy };
    const lugar = recortaACaja(rect, caja);
    if (!lugar || lugar.ancho <= 0 || lugar.alto <= 0) return;
    // Recuperado de 2ba62c6: conservar el interior de la caja que pintó el
    // lienzo, descontando los márgenes que quedaron fuera del recorte.
    const padding = (lado, factor, recorte) => Math.max(0,(Number(r.relleno?.[lado])||0)*escala*factor-recorte);
    let arriba = padding("arr",sy,lugar.y-rect.y);
    let abajo = padding("aba",sy,rect.y+rect.alto-lugar.y-lugar.alto);
    const maxRelleno = Math.max(0,lugar.alto-1);
    if (arriba + abajo > maxRelleno) {
      const factor = maxRelleno / (arriba + abajo);
      arriba *= factor; abajo *= factor;
    }
    let izquierda = padding("izq",sx,lugar.x-rect.x);
    let derecha = padding("der",sx,rect.x+rect.ancho-lugar.x-lugar.ancho);
    const maxHorizontal = Math.max(0,lugar.ancho-1);
    if (izquierda + derecha > maxHorizontal) {
      const factor = maxHorizontal / (izquierda + derecha);
      izquierda *= factor; derecha *= factor;
    }
    const px = (Number(r.medidaTexto?.px) || r.tamanoDp*escala || 14*escala)*sy;
    Object.assign(campoTexto.style, {
      left:lugar.x+"px", top:lugar.y+"px", width:lugar.ancho+"px", height:lugar.alto+"px",
      fontSize:px+"px", fontFamily:"Roboto, 'Noto Sans', system-ui, sans-serif", fontWeight:String(r.peso || 400),
      paddingLeft:izquierda+"px", paddingRight:derecha+"px", paddingTop:arriba+"px", paddingBottom:abajo+"px",
      backgroundColor:r.campoFondo, color:r.colorTexto, caretColor:r.colorTexto,
      backgroundImage: !r.fondo && lugar.y+lugar.alto >= rect.y+rect.alto-0.5
        ? "linear-gradient("+r.colorTexto+","+r.colorTexto+")" : "none",
      backgroundRepeat:"no-repeat", backgroundPosition:"center bottom", backgroundSize:"100% "+Math.max(1,escala*sy)+"px",
    });
    campoTexto.style.setProperty("--android-pista",r.colorPista || r.colorTexto);
  }

  // Cerrar es perder el foco, no descartar lo tecleado: si quedaba una escritura aplazada se entrega
  // antes. El campo se oculta y se le quita el foco; `focoTexto` se limpia ANTES del `blur` para que
  // el manejador no vuelva a entrar aquí.
  async function cerrarCampoTexto(entregar = true) {
    if (!campoTexto || !focoTexto) {
      if (entregar && escrituraEnVuelo) return !!(await escrituraEnVuelo);
      return true;
    }
    const foco = focoTexto, sesion = idSesion;
    const pendiente = !!temporizadorEscritura;
    if (temporizadorEscritura) clearTimeout(temporizadorEscritura);
    temporizadorEscritura = 0;
    // Detach synchronously before blur or another pointer handler can close a
    // newly focused field. The queued write owns the captured value/session.
    focoTexto = null;
    const activo = document.activeElement === campoTexto;
    campoTexto.hidden = true;
    if (activo) campoTexto.blur();
    let ok = true;
    if (entregar && pendiente) ok = !!(await escribirAhora(foco, sesion));
    else if (entregar && escrituraEnVuelo) ok = !!(await escrituraEnVuelo);
    if (!apagado && sesion === idSesion) pintarRender();
    return ok && sesion === idSesion;
  }

  // Entrega el texto final al intérprete repitiendo el guion completo. Solo se fusiona con el último
  // paso si ese paso es un `--escribir` del MISMO EditText: así teclear después de un clic no mueve
  // la escritura por delante del clic, y dos EditText distintos conservan cada uno su texto.
  async function enviarEscritura(idRef, valor) {
    if (apagado || pulsando || typeof idRef !== "string" || !idRef) return null;
    // La copia se toma ANTES de tocar el guion: si el intérprete rechaza el paso, `ejecutaGuion`
    // lo vacía y hay que devolver los pasos anteriores sin el paso rechazado.
    const sesion = idSesion;
    const copia = guion.map((p) => ({ ...p }));
    textosEscritos.set(idRef, valor);
    const ultimo = guion[guion.length - 1];
    if (ultimo && ultimo.tipo === "escribir" && ultimo.idRef === idRef) ultimo.valor = valor;
    else guion.push({ tipo: "escribir", idRef, valor });
    const pintado = await ejecutaGuion(0, "Escribiendo en " + idRef + "…", {sesionEsperada:sesion});
    if (!pintado && sesion === idSesion) {
      // `ejecutaGuion` descarta el guion desde cero al fallar; aquí solo falló la escritura, así
      // que se devuelven los clics y los textos anteriores tal como estaban.
      guion.length = 0;
      guion.push(...copia);
      textosEscritos.delete(idRef);
    }
    return pintado;
  }

  function escribirAhora(foco = focoTexto, sesion = idSesion) {
    if (!foco) return Promise.resolve(null);
    const {idRef, valor} = foco, anterior = escrituraEnVuelo;
    const turno = (async () => {
      if (anterior) await anterior;
      if (sesion !== idSesion || apagado) return null;
      return enviarEscritura(idRef, valor);
    })();
    escrituraEnVuelo = turno;
    void turno.finally(() => { if (escrituraEnVuelo === turno) escrituraEnVuelo = null; }).catch(() => {});
    return turno;
  }

  function programarEscritura() {
    if (temporizadorEscritura) clearTimeout(temporizadorEscritura);
    const entregar = () => {
      // Keep the latest guest text pending while another command occupies the interpreter.
      if (apagado || !focoTexto) { temporizadorEscritura = 0; return; }
      if (pulsando) {
        temporizadorEscritura = setTimeout(entregar, 40);
        return;
      }
      temporizadorEscritura = 0;
      void escribirAhora();
    };
    temporizadorEscritura = setTimeout(entregar, ESPERA_ESCRITURA);
  }

  async function abrirCampoTexto(canvas, rect, evento) {
    if (!campoTexto || apagado || !rect || !rect.idRef) return;
    const sesion=idSesion;
    if ((focoTexto && focoTexto.idRef !== rect.idRef) || escrituraEnVuelo) {
      if (!await cerrarCampoTexto() || sesion!==idSesion || apagado) return;
      const actual=rectDeIdRef(canvas,rect.idRef);
      if (!actual || actual.tipo!==rect.tipo) return;
      rect=actual;
    }
    if (pulsando) return;
    focoTexto = { canvas, idRef: rect.idRef, valor: textoInicialDe(canvas, rect) };
    campoTexto.value = focoTexto.valor;
    campoTexto.placeholder = typeof rect.pista === "string" ? rect.pista : "";
    campoTexto.hidden = false;
    campoTexto.setAttribute("aria-label", "Texto del EditText " + rect.idRef + " del emulador");
    // el mismo `pointerdown` sube al documento: sin esta marca el cierre de «toca fuera» lo cerraría
    ignorarCierreTexto = evento || null;
    colocarCampoTexto();
    const caret = caretInicial(campoTexto, evento?.pointerType ? evento.clientX : undefined);
    campoTexto.focus({preventScroll:true});
    if (typeof campoTexto.setSelectionRange === "function") {
      campoTexto.setSelectionRange(caret, caret);
    }
    // Repintar ya: con el foco puesto, `modeloDelEmulador` oculta el `textoDinamico` de este nodo
    // para que el canvas no pinte debajo del `<input>` el mismo texto que muestra el campo.
    pintarRender();
  }

  function montarCampoTexto() {
    if (!conDocumento() || campoTexto) return;
    const campo = document.createElement("input");
    campo.type = "text";
    campo.className = "previa-campo-texto";
    campo.autocomplete = "off";
    campo.spellcheck = false;
    campo.hidden = true;
    campo.setAttribute("aria-label", "Texto del EditText del emulador");
    document.body.appendChild(campo);
    campo.addEventListener("input", () => {
      if (!focoTexto) return;
      focoTexto.valor = campo.value;
      programarEscritura();
    });
    campo.addEventListener("keydown", async (e) => {
      if (!focoTexto) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (temporizadorEscritura) { clearTimeout(temporizadorEscritura); temporizadorEscritura = 0; }
        // Enter entrega el texto pendiente y espera al modelo nuevo antes de seguir: en la app
        // real Enter abre el menú de desbordamiento, así que no se modela `onEditorAction`.
        await escribirAhora();
      } else if (e.key === "Escape") {
        e.preventDefault();
        cerrarCampoTexto();
      }
    });
    // el IME dispara `input` igual que el teclado físico; `compositionend` solo asegura que un
    // carácter pendiente quede contado si el navegador no emitió `input` al cerrar la composición
    campo.addEventListener("compositionend", () => {
      if (focoTexto) { focoTexto.valor = campo.value; programarEscritura(); }
    });
    campo.addEventListener("blur", () => { if (focoTexto) cerrarCampoTexto(); });
    // El campo se agranda hasta 24×18 px para poder teclear en rects diminutos. Ese margen no debe
    // robarle el toque al EditText vecino: si el puntero cae fuera del rect dibujado, se cierra el
    // campo una sola vez y se entrega el mismo pointerdown al canvas para que reparta el toque.
    campo.addEventListener("pointerdown", (e) => {
      if (!focoTexto) return;
      const canvas = focoTexto.canvas;
      const r = rectDeIdRef(canvas, focoTexto.idRef);
      const espacio = canvas.__espacio || { ancho: 0, alto: 0 };
      const caja = typeof canvas.getBoundingClientRect === "function" ? canvas.getBoundingClientRect() : null;
      if (!r || !caja || !(caja.width > 0) || !(caja.height > 0) ||
          !(espacio.ancho > 0) || !(espacio.alto > 0)) return;
      const x = (e.clientX - caja.left) * (espacio.ancho / caja.width);
      const y = (e.clientY - caja.top) * (espacio.alto / caja.height);
      if (x >= r.x && x <= r.x + r.ancho && y >= r.y && y <= r.y + r.alto) return;
      e.preventDefault();
      cerrarCampoTexto();
      canvas.dispatchEvent(new PointerEvent("pointerdown", {
        bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY,
        pointerId: e.pointerId, pointerType: e.pointerType,
      }));
    });
    campoTexto = campo;
  }

  // Un clic en el canvas se traduce a la vista que hay debajo, en las coordenadas lógicas del
  // panel. Si esa vista no tiene listener, el clic no hace nada (y no se inventa un aviso). Los dos
  // canvas —el del panel de la vista dividida y el de Pantalla— se conectan igual.
  // Un clic en un canvas se traduce a la vista que hay debajo, en las coordenadas lógicas del
  // panel. Es la misma orden para el panel, Pantalla y la miniatura flotante: no hay un segundo
  // camino de selección y ningún gesto de mirar escribe en el documento ni en OPFS.
  function ponerPulsos(canvas, e) {
    // el espacio de la pintura manda: con él se midió el modelo y con él se pinta
    const espacio = canvas.__espacio || { ancho: 0, alto: 0 };
    const ancho = espacio.ancho;
    const alto = espacio.alto;
    const caja = typeof canvas.getBoundingClientRect === "function" ? canvas.getBoundingClientRect() : null;
    if (!(ancho > 0) || !(alto > 0) || !caja || !(caja.width > 0) || !(caja.height > 0)) return;
    const x = (e.clientX - caja.left) * (ancho / caja.width);
    const y = (e.clientY - caja.top) * (alto / caja.height);
    // Un solo espacio de escalado para el toque: el del lienzo. El modelo se reescala aquí con
    // las medidas del canvas, las mismas con que se convirtieron x e y; usar el tamaño de pantalla
    // elegido mezclaba dos cajas y el toque caía en el EditText anterior.
    if (apagado) return;
    // En los dos canvas del emulador se usa el MISMO modelo escalado que acaba de pintar
    // `pintarRender`; si se reescalara aquí al tamaño del lienzo, el desplazamiento en dp se
    // aplicaría dos veces y el clic caería en la fila de al lado. La miniatura del editor sigue
    // midiendo sobre el modelo del layout, que es otro camino.
    const esEmulador = canvas && (canvas.id === "previa-lateral-canvas" || canvas.id === "vista-previa");
    if (edicionEjecucion && canvas.id === "previa-lateral-canvas") {
      e.preventDefault();
      if (canvas.__dialogoPintado || (Number.isFinite(canvas.__decorAbajo) && y > alto - canvas.__decorAbajo)) {
        seleccionarEnEjecucion(null); return;
      }
      seleccionarEnEjecucion(nodoEnPunto(canvas.__modeloPintado, ancho, alto, x, y - bajadaDe(canvas),
        desplazamientoDe(canvas), desplazamientoXDe(canvas)));
      return;
    }
    const modal = esEmulador ? objetivoDialogoPintado(canvas.__dialogoPintado,x,y) : null;
    if (modal) {
      e.preventDefault();
      // La actividad debajo del diálogo nunca recibe el toque. Sólo un
      // control pintado, registrado por el huésped, puede disparar la orden.
      if (modal.zona && !modal.zona.editable) void pulsar(modal.zona.id);
      else if (modal.accion) void pulsar(modal.accion);
      return;
    }
    const modelo = esEmulador ? (canvas.__modeloPintado || modeloDelEmulador())
      : modeloParaFramebuffer(modeloActual(), ancho, alto);
    // El MISMO desplazamiento con el que se pintó: sin él el clic caería en la fila que estaba
    // debajo del dedo antes de desplazar, no en la que ve el usuario.
    const corre = desplazamientoDe(canvas);
    // La misma palanca horizontal con la que se pintó: el menú corre en X y el toque debe caer
    // sobre el ítem que se ve, no sobre la fila que ocupaba su sitio antes del desplazamiento.
    const correX = desplazamientoXDe(canvas);
    // El pintor baja la actividad `decor.arriba` píxeles para dejar la banda del sistema. El dedo
    // toca lo que VE, así que esa bajada se resta antes de preguntar por el nodo: sin ella, el
    //EditText pintado caía sobre la primera fila de la lista y los ítems del menú sobre el siguiente.
    // En los dos canvas del emulador se resta la bajada del decor; la miniatura del editor pinta
    // el layout dibujado, sin bandas del sistema, y mide sobre el modelo del editor.
    const bajada = esEmulador ? bajadaDe(canvas) : 0;
    const yVisible = y - bajada;
    const bandaAbajo = Number.isFinite(canvas.__decorAbajo) ? canvas.__decorAbajo : 0;
    if (bandaAbajo > 0 && y > alto - bandaAbajo) return;
    // Un EditText se queda con el toque: se abre el campo real y NO se entrega el clic al
    // contenedor que pueda tener listener, igual que en el framework.
    geometriaLienzo.hitTests++;
    const editable = editableEnPunto(modelo, ancho, alto, x, yVisible, corre, correX);
    if (editable) {
      e.preventDefault();
      ignorarCierreTexto = e;
      void abrirCampoTexto(canvas, editable, e);
      return;
    }
    geometriaLienzo.hitTests++;
    const nodo = oyenteEnPunto(modelo, ancho, alto, x, yVisible, corre, correX);
    if (!nodo) { void cerrarCampoTexto(); return; }
    e.preventDefault();
    if (!focoTexto && !escrituraEnVuelo) { void pulsar(nodo.idRef); return; }
    const sesion=idSesion, paquete=modeloActual()?.paquete;
    // Adapter row ids are positional. Verify the subtree visible at this id
    // did not change while the text write/filter was being delivered.
    const identidad = (m, id) => {
      const matches=nodosAplanados(m).filter(({nodo:n})=>n.idRef===id);
      const firma=n=>[n.tipo,n.id||"",textoDeNodo(n),(n.hijos||[]).map(firma)];
      return matches.length===1?JSON.stringify(firma(matches[0].nodo)):null;
    };
    const firma=identidad(modelo,nodo.idRef);
    void cerrarCampoTexto().then(ok => {
      if (!ok || sesion!==idSesion || modeloActual()?.paquete!==paquete || apagado) return;
      const actual=canvas.__modeloPintado||modeloDelEmulador();
      const area=canvas.__espacio;
      if (!area) return;
      const receptor=oyenteEnPunto(actual,area.ancho,area.alto,x,y-bajadaDe(canvas),
        desplazamientoDe(canvas),desplazamientoXDe(canvas));
      if (!receptor || receptor.idRef!==nodo.idRef) return;
      if (/^id\/[^:]+:\d+$/.test(nodo.idRef) && (!firma || identidad(actual,nodo.idRef)!==firma)) return;
      void pulsar(receptor.idRef);
    });
  }

  function conectarCanvas(idCanvas) {
    const canvas = document.getElementById(idCanvas || "previa-lateral-canvas");
    if (!canvas) return;
    // El ratón mantiene su clic inmediato. En táctil el pulso se decide AL SOLTAR: si el dedo se
    // movió lo bastante, fue un desplazamiento y no debe entrar en la carpeta que había debajo.
    let toque = null;
    canvas.addEventListener("pointerdown", (e) => {
      if (edicionEjecucion && canvas.id === "previa-lateral-canvas") {
        if (e.button !== 0 || arrastreEjecucion) return;
        ponerPulsos(canvas, e);
        iniciarArrastreEjecucion(canvas, e);
        return;
      }
      if (e.pointerType === "touch") {
        toque = { id: e.pointerId, y: e.clientY, base: desplazamientoDe(canvas), movido: false };
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* sin captura, el dedo sigue */ }
        return;
      }
      ponerPulsos(canvas, e);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (arrastreEjecucion && e.pointerId === arrastreEjecucion.id) {
        e.preventDefault();
        arrastreEjecucion.dx = e.clientX - arrastreEjecucion.x;
        arrastreEjecucion.dy = e.clientY - arrastreEjecucion.y;
        if (Math.hypot(arrastreEjecucion.dx, arrastreEjecucion.dy) >= 5) programarPintado();
        return;
      }
      if (!toque || e.pointerId !== toque.id) return;
      const dy = e.clientY - toque.y;
      if (!toque.movido && Math.abs(dy) < 6) return;
      toque.movido = true;
      e.preventDefault();
      fijarDesplazamiento(canvas, toque.base - dy / pxPorDpDe(canvas));
    }, { passive: false });
    const soltar = (e) => {
      if (arrastreEjecucion && e.pointerId === arrastreEjecucion.id) {
        soltarArrastreEjecucion(e);
        return;
      }
      if (!toque || e.pointerId !== toque.id) return;
      const gesto = toque;
      toque = null;
      if (!gesto.movido) ponerPulsos(canvas, e);
    };
    canvas.addEventListener("pointerup", soltar);
    const cancelarArrastre = (e) => {
      if (arrastreEjecucion && e.pointerId === arrastreEjecucion.id) {
        arrastreEjecucion = null; programarPintado();
      }
      if (toque && e.pointerId === toque.id) toque = null;
    };
    canvas.addEventListener("pointercancel", cancelarArrastre);
    canvas.addEventListener("lostpointercapture", cancelarArrastre);
    // La rueda no toca el documento ni la consola: solo mueve la pantalla del emulador. Se
    // registra como no pasiva para poder impedir que la página se desplace detrás del lienzo.
    canvas.addEventListener("wheel", (e) => {
      if (apagado || !modeloActual()) return;
      e.preventDefault();
      const espacio = canvas.__espacio || { alto: 0 };
      const modo = e.deltaMode;
      const pixeles = Number(e.deltaY) * (modo === 1 ? 16 : modo === 2 ? espacio.alto : 1);
      fijarDesplazamiento(canvas, desplazamientoDe(canvas) + pixeles / pxPorDpDe(canvas));
    }, { passive: false });
    // el teclado también puede pulsar la primera vista que responde: es la misma orden, sin puntero
    canvas.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (edicionEjecucion && canvas.id === "previa-lateral-canvas") { e.preventDefault(); return; }
      const primero = oyentesDeModelo(modeloActual())[0];
      if (!primero) return;
      e.preventDefault();
      pulsar(primero.idRef);
    });
  }

  // --- pintura ------------------------------------------------------------------------------
  function limpiarCanvas(canvas) {
    if (!canvas || !canvas.getContext) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function ponerEstadoVivo(texto, aviso) {
    for (const superficie of SUPERFICIES) {
      const estado = el(superficie.estadoVivo);
      if (!estado) continue;
      estado.textContent = texto;
      estado.classList.toggle("con-aviso", !!aviso);
    }
  }

  function pintarVivo() {
    if (!conDocumento()) return null;
    let primero = null;
    // La miniatura flotante entra en ESTE MISMO bucle: mismo `modeloVivo` y mismo contorno de
    // selección, sin entrar en SUPERFICIES (sus consumidores esperan los doce ids de consola,
    // pulsos, permisos e intercambio) y sin duplicar `dibujarContorno`.
    for (const superficie of [...SUPERFICIES, ...PINTURAS_EXTRA]) {
      const canvas = el(superficie.canvasVivo);
      if (!canvas) continue;
      if (superficie.canvasVivo === "previa-flotante-canvas") {
        const flotante = el("previa-flotante");
        if (!flotante || flotante.hidden || flotanteMinimizado) continue;
      }
      if (!modeloVivo) {
        limpiarCanvas(canvas);
        const estado = el(superficie.estadoVivo);
        if (estado) {
          estado.textContent = MENSAJE_SIN_ABRIR;
          estado.classList.remove("con-aviso");
        }
        continue;
      }
      const pintado = pintarModelo(canvas, modeloVivo);
      publicarGeometriaPintada(canvas, pintado);
      // el nodo seleccionado se marca en las dos superficies: el modelo es uno y el dibujo tiene
      // que contarlo igual en el panel del editor y en Pantalla
      if (editando && seleccion) {
        // El contorno se dibuja sobre lo que ve el usuario: modelo preparado y rect ya bajado por
        // la banda del sistema, igual que el hit-test de `conectarCanvasEditable`.
        const preparado = pintado && pintado.modelo;
        const nodo = nodoPorRuta((preparado || modeloVivo).raiz, seleccion);
        if (nodo && nodo.rect) {
          const bajada = bajadaDe(canvas);
          const rect = bajada ? { ...nodo.rect, y: nodo.rect.y + bajada } : nodo.rect;
          dibujarContorno(canvas, cajaDeCanvas(canvas, preparado || modeloVivo), rect, false);
        }
      }
      const estado = el(superficie.estadoVivo);
      if (estado && pintado && pintado.valida === false) {
        estado.textContent = "El layout no cabe en la caja del panel; se dibuja a tamaño de respaldo.";
      }
      if (!primero) primero = pintado;
    }
    actualizarPaleta();
    actualizarEstadoEdicion();
    actualizarPropiedades();
    actualizarJerarquia();
    return primero;
  }

  // La línea de estado del emulador en las dos superficies, sin depender de si hay modelo.
  function mensajeEmulador(texto) {
    for (const superficie of SUPERFICIES) {
      const estado = superficie.estadoRender ? el(superficie.estadoRender) : null;
      if (estado) estado.textContent = texto;
    }
    detalleEmulador(texto);
  }

  function cajaUtil(marco) {
    if (!marco || typeof getComputedStyle !== "function") return null;
    const cs = getComputedStyle(marco);
    const pl = parseFloat(cs.paddingLeft) || 0;
    const pr = parseFloat(cs.paddingRight) || 0;
    const pt = parseFloat(cs.paddingTop) || 0;
    const pb = parseFloat(cs.paddingBottom) || 0;
    const ancho = marco.clientWidth - pl - pr;
    let alto = marco.clientHeight - pt - pb;
    // El render recorta su contenido: aunque el marco mida más (o quede desplazado), el lienzo
    // nunca puede bajar del borde visible. Medir solo el `clientHeight` del marco dejaba un canvas
    // de 273 px dentro de un render de 73 px en ventanas bajas.
    const render = typeof marco.closest === "function" ? marco.closest("#previa-render") : null;
    if (render && typeof render.getBoundingClientRect === "function") {
      const rc = render.getBoundingClientRect();
      const mc = marco.getBoundingClientRect();
      alto = Math.min(alto, Math.min(mc.bottom, rc.bottom) - Math.max(mc.top, rc.top) - pt - pb);
    }
    return ancho > 0 && alto > 0 ? { ancho, alto } : null;
  }

  // Ajusta el canvas a la relación del tamaño elegido dentro de su marco. Se hace con píxeles
  // explícitos para que la relación no dependa de cómo negocie el navegador `aspect-ratio`; así el
  // modelo y el lienzo dicen lo mismo y el dibujo no se deforma.
  function ajustarCanvas(canvas, anchoDp, altoDp) {
    if (!canvas) return;
    const marco = canvas.parentElement;
    const caja = cajaUtil(marco);
    if (!caja) return;
    // la misma caja y el mismo tamaño de pantalla dan el mismo lienzo: repetir el ajuste por un
    // aviso de tamaño que no cambió nada movería el dibujo sin motivo (un cambio de capa lo provoca)
    const clave = caja.ancho + "x" + caja.alto + "|" + anchoDp + "x" + altoDp;
    if (medidasCanvasAplicadas.get(canvas) === clave) return;
    medidasCanvasAplicadas.set(canvas, clave);
    const relacion = anchoDp / altoDp;
    let ancho = caja.ancho;
    let alto = ancho / relacion;
    if (alto > caja.alto) { alto = caja.alto; ancho = alto * relacion; }
    ancho = Math.max(1, Math.floor(ancho));
    alto = Math.max(1, Math.floor(alto));
    if (canvas.style.width !== ancho + "px") canvas.style.width = ancho + "px";
    if (canvas.style.height !== alto + "px") canvas.style.height = alto + "px";
  }

  function ajustarPantallas() {
    ajustarCanvas(el("previa-lateral-canvas"), pantalla.ancho, pantalla.alto);
    ajustarCanvas(el("vista-previa"), pantalla.ancho, pantalla.alto);
  }

  // Pausa el ajuste del lienzo mientras dura un gesto de la consola. El aviso del observador llega
  // después de pintar, así que la pausa se levanta dos cuadros más tarde (y el turno invalida las
  // pausas viejas si el gesto se repite, como en un arrastre).
  function pausarAjusteCanvas() {
    const turno = ++turnoPausa;
    pausaCanvas = true;
    if (typeof requestAnimationFrame !== "function") { pausaCanvas = false; return; }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const soltar = () => { if (turno === turnoPausa) pausaCanvas = false; };
      if (typeof setTimeout === "function") setTimeout(soltar, 0); else soltar();
    }));
  }

  // La pantalla apagada: un lienzo negro con el rótulo, sin tocar la última apk ni el modelo que
  // quedó en memoria. Encender vuelve a pedir `apkc preview` y pinta lo que devuelva.
  function dibujarApagado(canvas) {
    if (!canvas || !canvas.getContext) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const ancho = Math.max(1, Math.round(canvas.clientWidth || canvas.width || 1));
    const alto = Math.max(1, Math.round(canvas.clientHeight || canvas.height || 1));
    const dpr = typeof window !== "undefined" && window.devicePixelRatio
      ? Math.min(2, Math.max(1, window.devicePixelRatio)) : 1;
    if (canvas.width !== Math.round(ancho * dpr) || canvas.height !== Math.round(alto * dpr)) {
      canvas.width = Math.round(ancho * dpr);
      canvas.height = Math.round(alto * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, ancho, alto);
    canvas.__espacio = { ancho, alto };
    if (canvas.dataset) canvas.dataset.nodos = "";
  }

  function desplazamientoDe(canvas) {
    return canvas && Number.isFinite(desplazamientoPorCanvas.get(canvas.id))
      ? desplazamientoPorCanvas.get(canvas.id) : 0;
  }

  // La palanca horizontal del menú se lee del espacio publicado por el último pintado, igual que
  // el desplazamiento vertical se lee de su propio mapa. Así el clic y el dedo consultan el MISMO
  // número con el que se pintaron las rectas: un agente externo fija `medir.desplazamientoX` al
  // pintar, el pintor lo publica en `canvas.__espacio` y el hit-test lo reutiliza sin volver a
  // calcularlo ni escribir en el modelo.
  function desplazamientoXDe(canvas) {
    const espacio = canvas && canvas.__espacio;
    return espacio && Number.isFinite(espacio.desplazamientoX) ? espacio.desplazamientoX : 0;
  }

  // Aclampa al contenido y repinta. El tope sale del MODELO que se está pintando (el mismo que
  // consume el pintor), así que la última fila nunca se pasa y un modelo que cabe no se mueve.
  function fijarDesplazamiento(canvas, valor) {
    const modelo = modeloDelEmulador();
    if (!modelo) return 0;
    const numero = Number(valor);
    const maximo = maxDesplazamiento(modelo);
    const siguiente = Math.max(0, Math.min(maximo, Number.isFinite(numero) ? Math.round(numero) : 0));
    if (siguiente === desplazamientoDe(canvas)) return siguiente;
    if (canvas) desplazamientoPorCanvas.set(canvas.id, siguiente);
    pintarRender("desplazamiento");
    return siguiente;
  }

  // Píxeles del lienzo por dp del modelo. Rueda y dedo entregan píxeles; el desplazamiento se
  // guarda en dp para que el mismo número sirva al pintor y al hit-test en cualquier tamaño.
  function pxPorDpDe(canvas) {
    const espacio = canvas && canvas.__espacio;
    const modelo = modeloDelEmulador();
    const altoDp = modelo && modelo.pantalla && Number(modelo.pantalla.alto) > 0
      ? Number(modelo.pantalla.alto) : 0;
    return espacio && espacio.alto > 0 && altoDp > 0 ? espacio.alto / altoDp : 1;
  }

  // Copia de cada nodo (con `hijos` propio) para apartar el texto del `<input>` sin tocar la copia
  // escalada que `modeloParaFramebuffer` reutiliza en el repintado siguiente. Los objetos que no
  // son hijos se comparten: solo se quita la clave `textoDinamico` del nodo copiado.
  function clonarArbolParaTexto(nodo) {
    if (!nodo || typeof nodo !== "object") return nodo;
    const copia = { ...nodo };
    if (Array.isArray(nodo.hijos)) copia.hijos = nodo.hijos.map(clonarArbolParaTexto);
    return copia;
  }

  // `pintarModelo` vuelve a aplicar las capturas `TextView.setText` sobre `textoDinamico`. La del
  // EditText es anterior al tecleo: si se reaplica, el pintor ve cadena vacía y dibuja la pista en
  // vez de lo escrito. Se aparta SOLO en la copia que se entrega al pintor, nunca en el modelo
  // publicado por el intérprete, que conserva la captura del usuario como evidencia.
  function capturasSinTecleo(modelo) {
    if (!modelo || !modelo.ejecucion || !Array.isArray(modelo.ejecucion.capturas) ||
        !textosEscritos.size) return modelo;
    return { ...modelo, ejecucion: { ...modelo.ejecucion,
      capturas: modelo.ejecucion.capturas.filter((c) =>
        !(c && c.origen === "TextView.setText" && textosEscritos.has(String(c.idRef || "")))) } };
  }

  function modeloDelEmulador() {
    const modelo = modeloActual();
    if (!modelo) return null;
    const escalado = modeloParaFramebuffer(modelo, pantalla.ancho, pantalla.alto);
    // El `textoDinamico` es estado de la ejecución: al cerrar el campo el pintor lo necesita para
    // dibujar lo tecleado. La copia escalada se comparte con el hit-test, así que se clona antes
    // de apartar el texto del `<input>` que tiene el foco.
    if (focoTexto && escalado) {
      const copia = clonarArbolParaTexto(escalado);
      for (const { nodo } of nodosAplanados(copia)) {
        if (nodo && nodo.idRef === focoTexto.idRef && esEditableTexto(nodo.tipo)) delete nodo.textoDinamico;
      }
      return capturasSinTecleo(copia);
    }
    return capturasSinTecleo(escalado);
  }

  function escribirBytesPTY(bytes, ui) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) return Promise.resolve(false);
    const entrada = el(ui.entrada);
    const sesionEntrada = idSesion;
    const terminalEntrada = terminalSeleccionadaPTY;
    const restaurarFoco = !!entrada && document.activeElement === entrada;
    const operacion = colaEscriturasPTY.then(async () => {
      if (apagado || idSesion !== sesionEntrada || terminalSeleccionadaPTY !== terminalEntrada) return false;
      const resumen = resumenEjecucion(modeloActual());
      const terminal = resumen && resumen.terminales.find((candidato) =>
        candidato.pid + ":" + candidato.fd === terminalEntrada);
      const estado = el(ui.estado);
      if (!terminal || !terminal.connected || !terminal.running) {
        if (estado) estado.textContent = "no hay una PTY activa para recibir entrada";
        return false;
      }
      await hospedador.cwd(carpeta);
      const respuesta = await hospedador.ejecutar(
        argvDeEscrituraPTY(sesionEntrada, terminal.fd, terminal.pid, bytes));
      // Cambiar de APK mientras el worker escribía no debe repintar el modelo viejo sobre el nuevo.
      if (idSesion !== sesionEntrada || terminalSeleccionadaPTY !== terminalEntrada) return false;
      recordarInstancias(respuesta);
      const modelo = modeloDeSalida(respuesta && respuesta.consola);
      if (!modelo || (respuesta && respuesta.codigo !== 0)) {
        const motivo = String((respuesta && (respuesta.error || respuesta.consola)) || "").trim();
        throw new Error(motivo || "la escritura PTY no devolvió un modelo legible");
      }
      modeloDeClics = modelo;
      pintarVistaPrevia(modelo);
      // La respuesta WASM repinta el panel y puede dejar el foco en body. Si la persona estaba
      // escribiendo en esta terminal, conserva el campo para que la siguiente tecla siga llegando.
      if (restaurarFoco && document.activeElement !== entrada) entrada.focus({ preventScroll: true });
      if (estado) estado.textContent = "PTY activa · PID " + terminal.pid;
      return true;
    });
    colaEscriturasPTY = operacion.catch((error) => {
      const estado = el(ui.estado);
      if (estado) estado.textContent = "no se pudo escribir en la PTY: " +
        (error && error.message ? error.message : error);
    });
    return operacion;
  }

  function vaciarBufferPTY(ui) {
    if (temporizadorBufferPTY) clearTimeout(temporizadorBufferPTY);
    temporizadorBufferPTY = 0;
    if (!bufferPTY.length) return Promise.resolve(false);
    const bytes = Uint8Array.from(bufferPTY);
    bufferPTY = [];
    return escribirBytesPTY(bytes, ui);
  }

  function encolarBytesPTY(bytes, ui, inmediato = false) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) return;
    if (bufferPTY.length + bytes.length > 65536) {
      const estado = el(ui.estado);
      if (estado) estado.textContent = "la entrada PTY pendiente supera el límite de 64 KiB";
      return;
    }
    for (const byte of bytes) bufferPTY.push(byte);
    if (inmediato) {
      void vaciarBufferPTY(ui).catch(() => {});
    } else if (!temporizadorBufferPTY) {
      temporizadorBufferPTY = setTimeout(() => {
        void vaciarBufferPTY(ui).catch(() => {});
      }, 20);
    }
  }

  function redimensionarPTY(ui, terminal, dimensiones) {
    const sesionEntrada = idSesion;
    const identidad = terminal.pid + ":" + terminal.fd;
    const clave = sesionEntrada + ":" + identidad;
    const firma = [dimensiones.rows, dimensiones.columns, dimensiones.xPixels, dimensiones.yPixels].join(":");
    if (dimensionesPTYEnviadas.get(clave) === firma) return Promise.resolve(false);
    const restaurarFoco = document.activeElement === el(ui.entrada);
    const operacion = colaEscriturasPTY.then(async () => {
      if (apagado || idSesion !== sesionEntrada || terminalSeleccionadaPTY !== identidad) return false;
      const resumen = resumenEjecucion(modeloActual());
      const actual = resumen && resumen.terminales.find((candidato) =>
        candidato.pid + ":" + candidato.fd === identidad);
      const estado = el(ui.estado);
      if (!actual || !actual.connected || !actual.running) return false;
      if (actual.rows === dimensiones.rows && actual.columns === dimensiones.columns &&
          actual.xPixels === dimensiones.xPixels && actual.yPixels === dimensiones.yPixels) {
        dimensionesPTYEnviadas.set(clave, firma);
        return false;
      }
      await hospedador.cwd(carpeta);
      const respuesta = await hospedador.ejecutar(argvDeRedimensionarPTY(
        sesionEntrada, actual.fd, actual.pid, dimensiones));
      if (idSesion !== sesionEntrada || terminalSeleccionadaPTY !== identidad) return false;
      recordarInstancias(respuesta);
      const modelo = modeloDeSalida(respuesta && respuesta.consola);
      if (!modelo || (respuesta && respuesta.codigo !== 0)) {
        const motivo = String((respuesta && (respuesta.error || respuesta.consola)) || "").trim();
        throw new Error(motivo || "el cambio de tamaño PTY no devolvió un modelo legible");
      }
      dimensionesPTYEnviadas.set(clave, firma);
      modeloDeClics = modelo;
      pintarVistaPrevia(modelo);
      if (restaurarFoco) {
        const entrada = el(ui.entrada);
        if (entrada && document.activeElement !== entrada) entrada.focus({ preventScroll: true });
      }
      if (estado) estado.textContent = "PTY activa · PID " + actual.pid + " · " +
        dimensiones.columns + " × " + dimensiones.rows;
      return true;
    });
    colaEscriturasPTY = operacion.catch((error) => {
      const estado = el(ui.estado);
      if (estado) estado.textContent = "no se pudo redimensionar la PTY: " +
        (error && error.message ? error.message : error);
    });
    return operacion;
  }

  function programarRedimensionTerminal(ui) {
    const salida = el(ui.salida);
    if (!salida || !salida.getClientRects().length || salida.closest("[hidden]")) return;
    const resumen = resumenEjecucion(modeloActual());
    const terminal = resumen && resumen.terminales.find((candidato) =>
      candidato.pid + ":" + candidato.fd === terminalSeleccionadaPTY);
    if (!terminal || !terminal.connected || !terminal.running) return;
    const rect = salida.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const estilo = getComputedStyle(salida);
    if (!contextoMedicionPTY) contextoMedicionPTY = document.createElement("canvas").getContext("2d");
    const contexto = contextoMedicionPTY;
    if (contexto) contexto.font = estilo.font;
    const anchoCaracter = contexto ? contexto.measureText("M").width : Number.parseFloat(estilo.fontSize) * 0.6;
    const altoEstilo = Number.parseFloat(estilo.lineHeight);
    const altoLinea = Number.isFinite(altoEstilo) ? altoEstilo : Number.parseFloat(estilo.fontSize) * 1.45;
    const ancho = Math.max(0, salida.clientWidth - Number.parseFloat(estilo.paddingLeft || "0") -
      Number.parseFloat(estilo.paddingRight || "0"));
    const alto = Math.max(0, salida.clientHeight - Number.parseFloat(estilo.paddingTop || "0") -
      Number.parseFloat(estilo.paddingBottom || "0"));
    const dimensiones = dimensionarTerminalPTY(ancho, alto, anchoCaracter, altoLinea,
      Number(window.devicePixelRatio) || 1);
    const clave = idSesion + ":" + terminal.pid + ":" + terminal.fd;
    const firma = [dimensiones.rows, dimensiones.columns, dimensiones.xPixels, dimensiones.yPixels].join(":");
    if (dimensionesPTYEnviadas.get(clave) === firma) return;
    const pendiente = temporizadoresRedimensionPTY.get(clave);
    if (pendiente) clearTimeout(pendiente);
    temporizadoresRedimensionPTY.set(clave, setTimeout(() => {
      temporizadoresRedimensionPTY.delete(clave);
      void redimensionarPTY(ui, terminal, dimensiones).catch(() => {});
    }, 100));
  }

  function textoDesdeEntradaPTY(entrada, ui) {
    const texto = entrada && entrada.value;
    if (!texto) return;
    entrada.value = "";
    encolarBytesPTY(CODIFICADOR_UTF8.encode(texto), ui);
  }

  function pintarTerminales(modelo) {
    const resumen = resumenEjecucion(modelo);
    const terminales = resumen ? resumen.terminales : [];
    let terminal = terminales.find((candidato) => candidato.pid + ":" + candidato.fd === terminalSeleccionadaPTY);
    if (!terminal && terminales.length) {
      terminal = [...terminales].reverse().find((candidato) => candidato.running && candidato.connected) ||
        terminales[terminales.length - 1];
      terminalSeleccionadaPTY = terminal.pid + ":" + terminal.fd;
    }
    for (const superficie of SUPERFICIES) {
      const ui = superficie.terminal;
      const selector = el(ui.selector);
      const estado = el(ui.estado);
      const salida = el(ui.salida);
      const iniciar = el(ui.iniciar);
      const formulario = el(ui.formulario);
      const entrada = el(ui.entrada);
      const enviar = el(ui.enviar);
      if (!selector || !estado || !salida || !formulario || !entrada || !enviar) continue;
      const opciones = terminales.map((actual) => {
        const opcion = document.createElement("option");
        opcion.value = actual.pid + ":" + actual.fd;
        opcion.textContent = "PID " + actual.pid + " · fd " + actual.fd;
        return opcion;
      });
      selector.replaceChildren(...opciones);
      selector.value = terminal ? terminal.pid + ":" + terminal.fd : "";
      selector.disabled = terminales.length < 2;
      if (!terminal) {
        estado.textContent = resumen
          ? "La ejecución de vista previa terminó; inicia una sesión viva para abrir la PTY de la app."
          : "la app no ha abierto una PTY";
        salida.textContent = "No hay una sesión de terminal en esta ejecución.";
        if (iniciar) {
          iniciar.hidden = !resumen || apagado;
          iniciar.disabled = pulsando;
        }
        formulario.hidden = true;
        continue;
      }
      if (iniciar) iniciar.hidden = true;
      const tamano = terminal.rows && terminal.columns
        ? " · " + terminal.columns + " × " + terminal.rows : "";
      estado.textContent = "PID " + terminal.pid + " · fd " + terminal.fd + tamano +
        (terminal.running ? " · proceso activo" : " · proceso terminado");
      let texto = textoDeTerminal(terminal);
      if (texto.length > 131072) texto = "…salida anterior omitida en pantalla…\n" + texto.slice(-131072);
      salida.textContent = texto || (terminal.running ? "La terminal está abierta." : "La terminal no produjo texto.");
      formulario.hidden = false;
      const habilitada = terminal.connected && terminal.running && !apagado && !pulsando;
      entrada.disabled = !habilitada;
      enviar.disabled = !habilitada;
      entrada.placeholder = terminal.running ? "Enfoca para escribir en la sesión" : "El proceso ya terminó";
    }
  }

  function conectarTerminales() {
    for (const superficie of SUPERFICIES) {
      const ui = superficie.terminal;
      const selector = el(ui.selector);
      const iniciar = el(ui.iniciar);
      const formulario = el(ui.formulario);
      const entrada = el(ui.entrada);
      if (selector) selector.addEventListener("change", () => {
        terminalSeleccionadaPTY = selector.value;
        pintarTerminales(modeloActual());
        programarRedimensionTerminal(ui);
      });
      const salidaTerminal = el(ui.salida);
      if (salidaTerminal && typeof ResizeObserver === "function") {
        const observadorPTY = new ResizeObserver(() => programarRedimensionTerminal(ui));
        observadorPTY.observe(salidaTerminal);
      }
      if (iniciar) iniciar.addEventListener("click", async () => {
        const estado = el(ui.estado);
        if (pulsando || apagado) return;
        if (!resumenEjecucion(modeloActual())) {
          if (estado) estado.textContent = "abre una APK antes de iniciar su sesión interactiva";
          return;
        }
        pulsando = true;
        iniciar.disabled = true;
        if (estado) estado.textContent = "iniciando la sesión persistente de la app…";
        try {
          await hospedador.cwd(carpeta);
          const respuesta = await hospedador.ejecutar(argvDeActivacionPTY(idSesion,
            [...permisosConcedidos, ...permisosHelperSesion]));
          recordarInstancias(respuesta);
          const modelo = modeloDeSalida(respuesta && respuesta.consola);
          if (!modelo || (respuesta && respuesta.codigo !== 0)) {
            const motivo = String((respuesta && (respuesta.error || respuesta.consola)) || "").trim();
            if (estado) estado.textContent = motivo || "no se pudo iniciar la sesión interactiva";
            return;
          }
          modeloDeClics = modelo;
          pintarVistaPrevia(modelo);
          const actual = resumenEjecucion(modelo);
          if (estado && !(actual && actual.terminales.length)) {
            estado.textContent = "la sesión está activa, pero la app no abrió una PTY";
          }
        } catch (error) {
          if (estado) estado.textContent = "no se pudo iniciar la sesión interactiva: " +
            (error && error.message ? error.message : error);
        } finally {
          pulsando = false;
      actualizarControlMetodoExacto();
          pintarTerminales(modeloActual());
        }
      });
      if (entrada) {
        entrada.addEventListener("keydown", (evento) => {
          const bytes = bytesDeTeclaTerminal(evento);
          if (!bytes) return;
          evento.preventDefault();
          evento.stopPropagation();
          encolarBytesPTY(bytes, ui, evento.key.length !== 1 || evento.ctrlKey || evento.altKey);
        });
        entrada.addEventListener("beforeinput", (evento) => {
          if (evento.isComposing || evento.inputType !== "insertText" || !evento.data) return;
          evento.preventDefault();
          encolarBytesPTY(CODIFICADOR_UTF8.encode(evento.data), ui);
        });
        entrada.addEventListener("input", (evento) => {
          if (!evento.isComposing) textoDesdeEntradaPTY(entrada, ui);
        });
        entrada.addEventListener("compositionend", () => {
          setTimeout(() => textoDesdeEntradaPTY(entrada, ui), 0);
        });
        entrada.addEventListener("paste", (evento) => {
          const texto = evento.clipboardData && evento.clipboardData.getData("text/plain");
          if (typeof texto !== "string") return;
          evento.preventDefault();
          encolarBytesPTY(CODIFICADOR_UTF8.encode(texto), ui);
        });
      }
      if (formulario) formulario.addEventListener("submit", async (evento) => {
        evento.preventDefault();
        const estado = el(ui.estado);
        const resumen = resumenEjecucion(modeloActual());
        const terminal = resumen && resumen.terminales.find((candidato) =>
          candidato.pid + ":" + candidato.fd === terminalSeleccionadaPTY);
        if (!terminal || !terminal.connected || !terminal.running) {
          if (estado) estado.textContent = "no hay una PTY activa para recibir entrada";
          return;
        }
        if (pulsando || apagado || !entrada) return;
        const bytes = CODIFICADOR_UTF8.encode(entrada.value + "\r");
        if (bytes.byteLength > 65536) {
          if (estado) estado.textContent = "la orden supera el límite de 64 KiB";
          return;
        }
        entrada.value = "";
        try {
          await vaciarBufferPTY(ui);
          await escribirBytesPTY(bytes, ui);
        } catch (error) {
          if (estado) estado.textContent = "no se pudo escribir en la PTY: " +
            (error && error.message ? error.message : error);
        }
      });
    }
  }

  function pintarRender(motivo) {
    if (!conDocumento()) return null;
    if (apagado) { cerrarCampoTexto(); if (edicionEjecucion) cerrarEdicionEjecucion(); }
    if (!apagado) ajustarPantallas();
    const modelo = apagado ? null : modeloDelEmulador();
    let primero = null;
    for (const superficie of SUPERFICIES) {
      const canvas = el(superficie.canvasRender);
      if (!canvas) continue;
      const estado = superficie.estadoRender ? el(superficie.estadoRender) : null;
      if (apagado) {
        dibujarApagado(canvas);
        if (estado) estado.textContent = MENSAJE_APAGADO;
        detalleEmulador(MENSAJE_APAGADO);
        continue;
      }
      if (!modelo) {
        // el motivo del último fallo viene del evento: «no hay apk», «el preview falló» o el de arranque
        limpiarCanvas(canvas);
        if (estado) estado.textContent = motivo || MENSAJE_SIN_MODELO;
        detalleEmulador(motivo || MENSAJE_SIN_MODELO);
        continue;
      }
      geometriaLienzo.pintados++;
      const pintado = pintarModelo(canvas, modelo, {
        desplazamiento: desplazamientoDe(canvas), desplazamientoX: desplazamientoXDe(canvas),
      });
      // El desplazamiento se publica en el lienzo para que una sonda CDP pueda medirlo sin leer
      // estado interno; el hit-test de abajo usa el MISMO número que acaba de pintar.
      if (canvas.dataset) canvas.dataset.desplazamiento = String(desplazamientoDe(canvas));
      // El clic mide en el espacio con el que se pintó, no en el clientWidth del momento: si el panel
      // cambió de tamaño entre pintar y pulsar, el punto se desalinearía con los píxeles visibles.
      publicarGeometriaPintada(canvas, pintado);
      if (canvas.id === "previa-lateral-canvas") {
        canvas.__destinoArrastreEjecucion = null;
        if (edicionEjecucion) marcarEdicionEjecucion(canvas);
      }
      if (estado) {
        // la misma línea que escribe `vista-previa.js` para Pantalla, más el recordatorio del clic:
        // las dos superficies dicen lo mismo del mismo modelo. Este párrafo está fuera del flujo
        // (`.previa-estado-oculto`); el texto visible va a la capa flotante y al `title`.
        estado.textContent = textoDelModelo(modelo) + " Arranca en onCreate: pulsa una vista para " +
          "ejecutar su OnClickListener; se actualiza al compilar.";
        if (pintado && pintado.valida === false) {
          estado.textContent = "El modelo de vista previa no trae una pantalla medible (ancho o alto no " +
            "finitos); no se pinta nada.";
        }
        detalleEmulador(estado.textContent);
      }
      if (!primero) primero = pintado;
    }
    if (modelo) {
      pintarLog(modelo);
      pintarConsola(modelo);
      pintarOyentes(modelo);
    } else if (!apagado) {
      limpiarLog(motivo || MENSAJE_SIN_MODELO);
      pintarConsola(modelo);
      pintarOyentes(modelo);
    }
    pintarTerminales(modeloActual());
    // el menú de opciones sale del modelo, no del árbol: sin ejecución se cierra en vez de quedarse
    // con los ítems de una pantalla anterior
    pintarMenu(modelo);
    // el Toast es una capa efímera: se enseña sobre el teléfono y se retira solo; la consola conserva
    // todas sus líneas
    pintarToast(modelo);
    // el rect del EditText puede moverse al cambiar el tamaño de pantalla o el del panel; el campo
    // sigue al nodo pintado mientras tenga el foco
    colocarCampoTexto();
    actualizarControlMetodoExacto();
    return primero;
  }

  function programarPintado() {
    if (typeof requestAnimationFrame !== "function") {
      if (modo === "render") pintarRender(); else pintarVivo();
      return;
    }
    if (cuadro) return;
    cuadro = requestAnimationFrame(() => {
      cuadro = 0;
      if (!visible && !vistaActiva()) return;
      if (modo === "render") pintarRender(); else pintarVivo();
    });
  }

  // --- el layout en vivo --------------------------------------------------------------------
  // El layout se devuelve crudo: un modelo de Compose trae `compose:<clase>` y no debe reescribirse
  // a `res/A1.xml`; la clasificación en la línea de estado la hace `textoDelModelo` (vista-previa.js).
  function layoutDelModelo() {
    const modelo = modeloActual();
    return modelo && typeof modelo.layout === "string" ? modelo.layout : "";
  }

  async function nodosDelProyecto(forzar) {
    const ahora = Date.now();
    if (!forzar && Array.isArray(arbol) && ahora - arbolEn < 5000) return arbol;
    try {
      const r = await hospedador.arbol();
      arbol = (r && Array.isArray(r.nodos) ? r.nodos : []).filter((n) => n && !n.dir).map((n) => n.ruta);
    } catch (e) {
      arbol = [];
    }
    arbolEn = ahora;
    strings = null;
    colores = null;
    return arbol;
  }

  // Los `@string` del proyecto, del `values` base y sus variantes. Es una lectura de OPFS por
  // refresco (con caché de 5 s); si un values está roto, los demás siguen valiendo.
  async function stringsDelProyecto() {
    const ahora = Date.now();
    if (strings && ahora - stringsEn < 5000) return strings;
    const nodos = await nodosDelProyecto();
    const mapa = Object.create(null);
    for (const ruta of nodos.filter((r) => /\/res\/values[^/]*\/strings\.xml$/.test(r))) {
      try {
        const texto = await hospedador.texto(ruta);
        for (const m of String(texto).matchAll(/<string\s+name="([^"]+)"[^>]*>([^<]*)<\/string>/g)) {
          if (!(m[1] in mapa)) mapa[m[1]] = decodificarEntidades(m[2]);
        }
      } catch (e) { /* un values ilegible no impide pintar los demás */ }
    }
    strings = mapa;
    stringsEn = ahora;
    return mapa;
  }

  // Los colores de `res/values*/colors.xml`, con la misma caché que los `@string`. Sirven para que
  // un `android:background="@color/azul"` se vea en el dibujo sin compilar.
  async function coloresDelProyecto() {
    const ahora = Date.now();
    if (colores && ahora - coloresEn < 5000) return colores;
    const nodos = await nodosDelProyecto();
    const mapa = Object.create(null);
    for (const ruta of nodos.filter((r) => /\/res\/values[^/]*\/colors\.xml$/.test(r))) {
      try {
        const texto = await hospedador.texto(ruta);
        for (const m of String(texto).matchAll(/<color\s+name="([^"]+)"[^>]*>([^<]*)<\/color>/g)) {
          if (!(m[1] in mapa)) mapa[m[1]] = decodificarEntidades(m[2]);
        }
      } catch (e) { /* un values ilegible no impide pintar los demás */ }
    }
    colores = mapa;
    coloresEn = ahora;
    return mapa;
  }

  async function leerLayout(ruta) {
    // el documento abierto manda: lo que se dibuja es lo que se está escribiendo, aunque no se guarde
    if (estadoPestana && estadoPestana.ruta === ruta && editor && typeof editor.texto === "function") {
      return String(editor.texto());
    }
    // `hospedador.texto` devuelve "" tanto para un fichero vacío como para uno que ya no está, y
    // aquí los dos casos no son lo mismo: un layout borrado no es un layout en blanco
    const bytes = await hospedador.bytes(ruta);
    if (!bytes) throw new Error("no existe " + ruta);
    return new TextDecoder().decode(bytes);
  }

  function relativa(ruta) {
    return ruta.startsWith(carpeta + "/") ? ruta.slice(carpeta.length + 1) : ruta;
  }

  function estadoVivo(modelo, ruta, nota) {
    if (!conDocumento()) return;
    const marca = el("marca-sucio");
    const sucio = !!(marca && !marca.hidden && estadoPestana && estadoPestana.ruta === ruta);
    const partes = [relativa(ruta), modelo.nodos + (modelo.nodos === 1 ? " vista" : " vistas"),
      "en vivo (sin compilar)"];
    if (sucio) partes.push("sin guardar");
    if (modelo.sinStrings) partes.push(modelo.sinStrings + " @string sin resolver");
    if (nota) partes.push(nota);
    ponerEstadoVivo(partes.join(" · "), false);
  }

  async function refrescarVivo() {
    if (!conDocumento()) return;
    if (!visible && !vistaActiva()) return;
    const canvas = el("previa-vivo-canvas") || el("vista-layout-canvas");
    if (!canvas) return;
    const turno = ++turnoVivo;
    const base = { abierta: estadoPestana ? estadoPestana.ruta : null, layout: layoutDelModelo(), proyecto: carpeta };
    let ruta = null;
    let texto = null;
    let error = "";
    const intentar = async (rutas) => {
      for (const candidata of rutas) {
        try {
          const leido = await leerLayout(candidata);
          if (turno !== turnoVivo) return true;
          ruta = candidata;
          texto = leido;
          return true;
        } catch (e) {
          if (!error) error = String(e && e.message ? e.message : e);
        }
      }
      return false;
    };
    if (!(await intentar(candidatosDeLayout(base)))) {
      if (turno !== turnoVivo) return;
      const nodos = await nodosDelProyecto(true);
      if (turno !== turnoVivo) return;
      if (!(await intentar(candidatosDeLayout({ ...base, nodos })))) {
        rutaViva = null;
        modeloVivo = null;
        for (const superficie of SUPERFICIES) limpiarCanvas(el(superficie.canvasVivo));
        ponerEstadoVivo(nodos.length || error
          ? MENSAJE_SIN_LAYOUT + (error ? " (" + error + ")" : "")
          : MENSAJE_SIN_ABRIR, false);
        actualizarPaleta();
        actualizarEstadoEdicion();
        actualizarPropiedades();
        return;
      }
    }
    if (turno !== turnoVivo) return;
    const stringsMap = await stringsDelProyecto();
    const coloresMap = await coloresDelProyecto();
    if (turno !== turnoVivo) return;
    const resultado = modeloDeLayout(texto, { layout: ruta, strings: stringsMap, colores: coloresMap });
    if (!resultado.ok) {
      // un XML a medias no borra la pantalla que ya estaba bien: se avisa y se conserva
      ponerEstadoVivo("XML inválido" + (resultado.linea ? " (línea " + resultado.linea + ")" : "") +
        ": se conserva el último render" + (rutaViva ? " de " + relativa(rutaViva) : "") + ".", true);
      actualizarPaleta();
      actualizarEstadoEdicion();
      actualizarPropiedades();
      return;
    }
    rutaViva = ruta;
    modeloVivo = resultado.modelo;
    estadoVivo(modeloVivo, ruta);
    await cargarImagenes(modeloVivo);
    pintarVivo();
  }

  function programarVivo(espera) {
    clearTimeout(temporizadorVivo);
    temporizadorVivo = setTimeout(() => {
      temporizadorVivo = 0;
      refrescarVivo().catch((e) => falloSilencioso("refrescar el modo vivo", e));
    }, typeof espera === "number" ? espera : ESPERA_TECLEO);
  }

  function conectarEntrada() {
    const codigo = el("codigo");
    if (codigo) {
      codigo.addEventListener("input", () => {
        // un `input` que no dejó el diseñador es una edición a mano del XML: su pila deja de valer
        // (el texto que esperaba ya no está). La comparación con el texto esperado no depende de
        // que el evento llegue antes o después de `EDITOR.cambiar`.
        if (editando && codigo.value !== textoDiseno) {
          pilaDeshacer = [];
          pilaRehacer = [];
          rutaHistorial = null;
          actualizarHistorialDiseno();
        }
        if (!visible && !vistaActiva()) return;
        // si el layout mostrado es el documento que se escribe, basta el buffer; si no, no hay nada
        // que releer por teclear en otro fichero
        if (rutaViva && estadoPestana && estadoPestana.ruta === rutaViva) programarVivo(ESPERA_TECLEO);
        else if (!modeloVivo) programarVivo(ESPERA_TECLEO);
      });
    }
    const titulo = el("fichero-abierto");
    if (titulo && typeof MutationObserver === "function") {
      new MutationObserver(() => programarVivo(ESPERA_DOCUMENTO))
        .observe(titulo, { childList: true, characterData: true, subtree: true });
    }
    // crear, subir o borrar un layout no abre necesariamente un documento: el árbol repintado es la
    // señal de que la lista de ficheros cambió, y el layout mostrado puede ser otro (o ninguno)
    const arbolEl = el("arbol-pestana");
    if (arbolEl && typeof MutationObserver === "function") {
      new MutationObserver(() => programarVivo(ESPERA_ARBOL))
        .observe(arbolEl, { childList: true, subtree: true });
    }
    document.addEventListener(EVENTO_PREVIA, (e) => {
      if (!visible && !vistaActiva()) return;
      const detalle = e && e.detail ? e.detail : {};
      // un modelo que no viene de un clic es un build nuevo: la lista de clics vuelve a empezar.
      // Un repintado del mismo modelo que devolvió el clic (entrar en Pantalla, cambiar el tamaño,
      // mover la consola) llega con `pulsando` en false y NO puede borrar los clics ya entregados.
      if (reiniciaPulsos({ pulsando, modelo: detalle.modelo, modeloDeClics })) {
        reiniciarGuion(false, "modelo");
        apkActual = origenPrevia === "ultima" ? RUTA_ULTIMA_APK
          : origenPrevia === "soltada" ? rutaApkSoltada : "build/app.apk";
        // La identidad ya se fijó ANTES de la orden en las puertas que leen bytes (arrastre y ficha).
        // En el build, en cambio, cada compilación cambia el artefacto y su SHA se mide de nuevo.
        // La medición es asíncrona: se publica en `identidadPreviaPendiente` para que el módulo de
        // permisos la espere en la microtarea de ESTE MISMO evento, en vez de leer el hash anterior
        // y descartar la petición. Un evento más nuevo la invalida por `generacion` y, al resolverse,
        // solo hidrata si sigue siendo la misma apk. Nunca se usa el sufijo compartido `sin-hash`.
        const esBuild = apkActual === "build/app.apk";
        if (idPermisosApk) hidratarPermisos();
        const modelo = modeloActual();
        const generacion = ++generacionIdentidadPrevia;
        if (modelo && modelo.paquete && esBuild) {
          const ruta = apkActual;
          const medicion = fijarIdentidadDeApkActual(modelo.paquete).then((id) => {
            if (generacion !== generacionIdentidadPrevia) return idPermisosApk;
            if (id && apkActual === ruta && idPermisosApk === id) hidratarPermisos();
            return id;
          });
          identidadPreviaPendiente = medicion;
        }
      }
      // el modelo cambió: el canvas y los dos paneles se pintan ya. Un rAF dejaría la consola con
      // las capturas del build anterior justo cuando el preview falla, que es cuando más importa.
      pintarRender(detalle.mensaje);
      // un modelo que llega de fuera (apk soltada, build, encendido) también puede traer el
      // cronómetro corriendo: el pulso se enciende igual que tras un clic
      bombeoReloj.arrancar();
      // el layout del modelo puede decir cuál es el layout del proyecto si aún no hay ninguno vivo
      if (modo === "vivo" && !modeloVivo) programarVivo(ESPERA_PREVIA);
    });
  }

  // --- modo editar: añadir, arrastrar y borrar ------------------------------------------------
  // El panel no escribe el modelo: cambia el TEXTO del layout con `layout-editor.js` (puro) y lo
  // aplica con `editor.cambiar()`, así el cambio entra en el undo tree y el documento queda sucio
  // una sola vez. El canvas dibuja lo que devuelve `vista-xml.js`; no hay estado de documento aquí.
  function colorTema(nombre, respaldo) {
    if (!conDocumento() || typeof getComputedStyle !== "function") return respaldo;
    const valor = getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
    return valor || respaldo;
  }

  function nodoPorRuta(raiz, ruta) {
    let nodo = raiz;
    for (const i of Array.isArray(ruta) ? ruta : []) {
      if (!nodo || !Array.isArray(nodo.hijos) || !nodo.hijos[i]) return null;
      nodo = nodo.hijos[i];
    }
    return nodo || null;
  }

  function etiquetaDe(nodo) {
    if (!nodo) return "";
    return nodo.id ? nodo.id + " (" + nodo.tipo + ")" : String(nodo.tipo || "vista");
  }

  // El bloque común más largo dentro de un tramo que difiere. Separa las dos ediciones del cambio
  // de tipo de raíz: la etiqueta de apertura y la de cierre quedan como tramos sueltos, y los hijos
  // sirven de ancla y no se reescriben. Se acota el trabajo para no cuadrar un documento entero.
  function anclaComun(a, b, iniA, finA, iniB, finB) {
    const na = finA - iniA, nb = finB - iniB;
    if (na * nb > 250000) return null;
    let mejor = { longitud: 0, iniA: 0, iniB: 0 };
    let anterior = new Int32Array(nb + 1), actual = new Int32Array(nb + 1);
    for (let i = 1; i <= na; i++) {
      actual.fill(0);
      for (let j = 1; j <= nb; j++) {
        if (a[iniA + i - 1] === b[iniB + j - 1]) {
          actual[j] = anterior[j - 1] + 1;
          if (actual[j] > mejor.longitud) {
            mejor = { longitud: actual[j], iniA: iniA + i - actual[j], iniB: iniB + j - actual[j],
              finA: iniA + i, finB: iniB + j };
          }
        }
      }
      const vuelta = anterior; anterior = actual; actual = vuelta;
    }
    return mejor.longitud >= 8 ? mejor : null;
  }

  // Los cambios mínimos entre dos textos: cada tramo contiguo que difiere es una edición
  // independiente. `editor.cambiar(ini, fin, medio)` sustituye solo ese tramo, así que el undo tree
  // y los hijos del layout conservan los bytes que no cambiaron. Se devuelven de derecha a
  // izquierda para aplicarlos sin correr los índices de los tramos anteriores.
  function diferencias(a, b) {
    const cambios = [];
    const pendiente = [[0, a.length, 0, b.length]];
    while (pendiente.length) {
      const [desdeA, hastaA, desdeB, hastaB] = pendiente.pop();
      let iniA = desdeA, iniB = desdeB;
      const max = Math.min(hastaA - desdeA, hastaB - desdeB);
      while (iniA - desdeA < max && a[iniA] === b[iniB]) { iniA++; iniB++; }
      let finA = hastaA, finB = hastaB;
      while (finA > iniA && finB > iniB && a[finA - 1] === b[finB - 1]) { finA--; finB--; }
      if (finA === iniA && finB === iniB) continue;
      const ancla = anclaComun(a, b, iniA, finA, iniB, finB);
      if (ancla) {
        pendiente.push([ancla.finA, finA, ancla.finB, finB]);
        pendiente.push([iniA, ancla.iniA, iniB, ancla.iniB]);
      } else {
        cambios.push({ ini: iniA, fin: finA, medio: b.slice(iniB, finB) });
      }
    }
    if (!cambios.length) cambios.push({ ini: 0, fin: a.length, medio: b });
    return cambios.sort((x, y) => y.ini - x.ini);
  }

  function motivoNoEditable() {
    if (!editando) return "El modo editar está apagado.";
    if (!editor || typeof editor.texto !== "function") return "El editor no está disponible.";
    if (!modeloVivo) {
      return "El layout abierto no es un XML válido: corrígelo en el editor antes de editarlo aquí.";
    }
    if (!estadoPestana || estadoPestana.ruta !== rutaViva) {
      return "El layout que se dibuja no está abierto: ábrelo en el editor para editarlo aquí.";
    }
    return "";
  }

  function puedeEditar() {
    return motivoNoEditable() === "";
  }

  function textoEstadoEdicion() {
    if (!editando) return "";
    const motivo = motivoNoEditable();
    if (motivo) return motivo;
    const nodo = seleccion ? nodoPorRuta(modeloVivo.raiz, seleccion) : null;
    if (nodo) {
      const raiz = !seleccion.length;
      return "Seleccionado " + etiquetaDe(nodo) + (raiz ? " (layout raíz)" : "") +
        " · " + (raiz
          ? "cambia su tipo y sus propiedades en la ficha; no se borra."
          : "arrástralo para moverlo · Supr lo borra · Esc lo suelta.");
    }
    return "Clic en un elemento del dibujo para seleccionarlo; el hueco del layout selecciona la raíz. " +
      "Añade otros desde la paleta.";
  }

  function actualizarEstadoEdicion() {
    const estado = document.getElementById("previa-editar-estado");
    if (!estado) return;
    estado.hidden = !editando;
    estado.textContent = editando ? (notaEdicion || textoEstadoEdicion()) : "";
  }

  function avisarEdicion(texto) {
    notaEdicion = String(texto || "");
    actualizarEstadoEdicion();
  }

  function actualizarPaleta() {
    const paleta = document.getElementById("previa-paleta");
    if (paleta) paleta.hidden = !editando;
    if (!conDocumento()) return;
    const puede = puedeEditar();
    for (const boton of document.querySelectorAll("#previa-paleta button[data-tipo]")) boton.disabled = !puede;
  }

  // Aplica el XML nuevo al buffer. `editor.cambiar` devuelve el foco al textarea: en modo editar
  // se lo devolvemos al canvas para que Supr y Esc sigan funcionando sin volver a pulsar el nodo.
  // La ficha de propiedades pasa `enfocar: false`: el foco se queda en el campo que se está
  // editando y el canvas se repinta igual. Cada cambio del diseñador entra en su propia pila
  // (`pilaDeshacer`); `historial: false` lo usa el deshacer/rehacer para no apilar lo que revive.
  // Un cambio puede necesitar varios tramos (apertura y cierre de la raíz): se aplican todos antes
  // de apilar una sola entrada del diseñador.
  function aplicarXml(nuevo, mensaje, opciones) {
    if (!editor || typeof editor.texto !== "function") return false;
    const antes = String(editor.texto());
    if (nuevo === antes) {
      if (mensaje) avisarEdicion(mensaje);
      return false;
    }
    const cambios = diferencias(antes, nuevo);
    const registrar = !opciones || opciones.historial !== false;
    const seleccionAplicada = seleccion ? seleccion.slice() : null;
    // el texto esperado se pone ANTES de cada tramo: el `input` de `execCommand` llega de forma
    // sincrónica y, si el valor no fuera el que toca en ese instante, la pila se limpiaría a sí
    // misma a mitad del cambio (con dos tramos, el primero dejaría un texto intermedio).
    const textoPrevio = textoDiseno;
    try {
      // de derecha a izquierda: así los índices de los tramos que quedan por escribir no se mueven
      let esperado = antes;
      for (const cambio of cambios) {
        esperado = esperado.slice(0, cambio.ini) + cambio.medio + esperado.slice(cambio.fin);
        textoDiseno = esperado;
        editor.cambiar(cambio.ini, cambio.fin, cambio.medio,
          [cambio.ini + cambio.medio.length, cambio.ini + cambio.medio.length]);
      }
    } catch (e) {
      textoDiseno = textoPrevio;
      throw e;
    }
    if (registrar) {
      pilaDeshacer.push({ antes, despues: nuevo, seleccion: seleccionAplicada });
      pilaRehacer.length = 0;
      rutaHistorial = estadoPestana ? estadoPestana.ruta : null;
      actualizarHistorialDiseno();
    }
    if (!opciones || opciones.enfocar !== false) {
      const canvas = canvasVivo();
      if (canvas && typeof canvas.focus === "function") canvas.focus();
    }
    refrescarVivo().catch((e) => falloSilencioso("refrescar el modo vivo", e));
    if (mensaje) avisarEdicion(mensaje);
    return true;
  }

  function limpiarHistorialDiseno() {
    pilaDeshacer = [];
    pilaRehacer = [];
    textoDiseno = null;
    rutaHistorial = null;
    actualizarHistorialDiseno();
  }

  function actualizarHistorialDiseno() {
    if (!conDocumento()) return;
    const deshacerBoton = document.getElementById("previa-editar-deshacer");
    const rehacerBoton = document.getElementById("previa-editar-rehacer");
    if (deshacerBoton) deshacerBoton.disabled = !editando || !pilaDeshacer.length;
    if (rehacerBoton) rehacerBoton.disabled = !editando || !pilaRehacer.length;
    const eliminar = document.getElementById("previa-editar-eliminar");
    if (eliminar) eliminar.disabled = !editando;
  }

  // El historial solo vale mientras se edite el mismo fichero y nadie haya tocado el texto a mano;
  // si el fichero cambió, se avisa y se empieza de cero en vez de aplicar un XML de otro layout.
  function historialVigente() {
    if (!pilaDeshacer.length && !pilaRehacer.length) return true;
    if (!estadoPestana || !rutaHistorial || estadoPestana.ruta === rutaHistorial) return true;
    limpiarHistorialDiseno();
    avisarEdicion("El historial del diseño era de otro fichero: empieza de nuevo.");
    return false;
  }

  function focoDeDiseno() {
    const activo = document.activeElement;
    if (activo && activo !== document.body && document.contains(activo) &&
        typeof activo.focus === "function") return activo;
    return canvasVivo();
  }

  function deshacerDiseno() {
    if (!editando || !historialVigente()) return false;
    const paso = pilaDeshacer.pop();
    if (!paso) { avisarEdicion("No hay cambios del diseño que deshacer."); return false; }
    const foco = focoDeDiseno();
    pilaRehacer.push(paso);
    const previa = seleccion;
    seleccion = previa && (previa.length === 0 || leerPropiedades(paso.antes, previa).ok)
      ? previa.slice() : null;
    aplicarXml(paso.antes, "Deshecho el último cambio del diseño.",
      { enfocar: false, historial: false });
    actualizarHistorialDiseno();
    if (foco && document.contains(foco)) foco.focus();
    return true;
  }

  function rehacerDiseno() {
    if (!editando || !historialVigente()) return false;
    const paso = pilaRehacer.pop();
    if (!paso) { avisarEdicion("No hay cambios del diseño que rehacer."); return false; }
    const foco = focoDeDiseno();
    pilaDeshacer.push(paso);
    const objetivo = paso.seleccion;
    seleccion = objetivo && (objetivo.length === 0 || leerPropiedades(paso.despues, objetivo).ok)
      ? objetivo.slice() : null;
    aplicarXml(paso.despues, "Rehecho el último cambio del diseño.",
      { enfocar: false, historial: false });
    actualizarHistorialDiseno();
    if (foco && document.contains(foco)) foco.focus();
    return true;
  }

  function seleccionar(ruta) {
    // la raíz es la ruta vacía `[]`; `null` es «nada seleccionado»
    const limpia = Array.isArray(ruta) ? ruta.slice() : null;
    const igual = JSON.stringify(limpia) === JSON.stringify(seleccion);
    seleccion = limpia;
    if (!igual) { notaEdicion = ""; clavePropiedades = ""; }
    if (visible && modo === "vivo") pintarVivo();
    else { actualizarPaleta(); actualizarEstadoEdicion(); actualizarPropiedades(); actualizarJerarquia(); }
  }

  function anadir(tipo) {
    const motivo = motivoNoEditable();
    if (motivo) { avisarEdicion(motivo); return false; }
    const r = insertarElemento(String(editor.texto()), { tipo });
    if (!r.ok) { avisarEdicion("No se pudo añadir: " + r.error); return false; }
    seleccion = r.ruta;
    notaEdicion = "";
    return aplicarXml(r.xml, "Añadido " + tipo + (r.id ? " (id/" + r.id + ")" : "") + ".");
  }

  // --- soltar un tipo de la paleta en el dibujo ----------------------------------------------
  // El clic añade al final (rápido y con teclado); arrastrar coloca donde se suelta: en un marco
  // con márgenes y en un lineal en la posición que marca el punto. Nada se escribe hasta soltar.
  const UMBRAL_PALETA = 5;

  function esContenedorNodo(nodo) {
    return contenedorDe(nodo) !== "";
  }

  function hijosDelModelo(nodo) {
    return (nodo && Array.isArray(nodo.hijos) ? nodo.hijos : []).filter((h) => h && h.tipo);
  }

  // El contenedor más profundo bajo el punto: si se suelta sobre una vista, su padre; si sobre un
  // marco o un lineal, ese mismo. La raíz siempre vale.
  function contenedorEn(modelo, x, y) {
    let ruta = [];
    const golpe = golpeEn(modelo, x, y);
    if (golpe) ruta = golpe.ruta.slice();
    while (ruta.length) {
      const nodo = nodoPorRuta(modelo.raiz, ruta);
      if (esContenedorNodo(nodo)) return { ruta, nodo };
      ruta = ruta.slice(0, -1);
    }
    return esContenedorNodo(modelo.raiz) ? { ruta: [], nodo: modelo.raiz } : null;
  }

  // Calcula el destino de un tipo soltado en (x, y) del modelo, con la MISMA lógica que usa el
  // soltar y la que pinta el indicador: contenedor, índice y márgenes. `forma` es "linea" para un
  // lineal o "marco" para el resto.
  function destinoDeSoltar(tipo, x, y) {
    const modelo = modeloVivo;
    if (!modelo) return { ok: false, motivo: "No hay un layout dibujado sobre el que soltar." };
    const destino = contenedorEn(modelo, x, y);
    if (!destino) return { ok: false, motivo: "La raíz no admite hijos: elige un contenedor." };
    const padre = destino.nodo;
    const opciones = { tipo, padre: destino.ruta };
    if (contenedorDe(padre) === "lineal") {
      // un lineal coloca en orden: el punto decide entre qué hermanos entra
      const vertical = atributoLocal(padre.atributos, "orientation") !== "horizontal";
      const pos = vertical ? y : x;
      let indice = 0;
      for (const hijo of hijosDelModelo(padre)) {
        const r = hijo.rect;
        if (!r || !Number.isFinite(r.x)) continue;
        const centro = vertical ? r.y + r.alto / 2 : r.x + r.ancho / 2;
        if (centro < pos) indice++;
      }
      opciones.indice = indice;
      return {
        ok: true, padre, padreRuta: destino.ruta, opciones, indice, forma: "linea", vertical,
        padding: paddingDe(padre), x, y,
      };
    }
    // un marco coloca con márgenes: el punto donde se suelta, respecto al contenido del padre
    const pad = paddingDe(padre);
    opciones.indice = hijosDelModelo(padre).length;
    opciones.margen = {
      izquierda: Math.max(0, x - (padre.rect.x + pad.izq)),
      arriba: Math.max(0, y - (padre.rect.y + pad.arriba)),
    };
    return {
      ok: true, padre, padreRuta: destino.ruta, opciones, indice: opciones.indice,
      forma: "marco", margen: opciones.margen, padding: pad, x, y,
    };
  }

  function anadirEn(tipo, x, y) {
    const motivo = motivoNoEditable();
    if (motivo) { avisarEdicion(motivo); return false; }
    const destino = destinoDeSoltar(tipo, x, y);
    if (!destino.ok) { avisarEdicion(destino.motivo); return false; }
    const r = insertarElemento(String(editor.texto()), destino.opciones);
    if (!r.ok) { avisarEdicion("No se pudo añadir: " + r.error); return false; }
    seleccion = r.ruta;
    notaEdicion = "";
    return aplicarXml(r.xml, "Añadido " + tipo + (r.id ? " (id/" + r.id + ")" : "") +
      (destino.padreRuta.length ? " dentro de " + etiquetaDe(destino.padre) : "") + ".");
  }

  // --- el indicador de destino mientras se arrastra ------------------------------------------
  // Es una capa DOM (no se pinta en el canvas): así no se mezcla con el modelo y se apaga sin
  // repintar. En un marco, un hueco del tamaño exacto con el que entrará el tipo (`tamanoDeTipo`,
  // el mismo que escribe `elementoDe`) recortado al canvas; en un lineal, una línea del ancho del
  // hermano de referencia, no de todo el contenedor. Se recalcula en cada `pointermove`.
  function ocultarDestino() {
    const linea = document.getElementById("previa-destino-linea");
    const hueco = document.getElementById("previa-destino-hueco");
    if (linea) linea.hidden = true;
    if (hueco) hueco.hidden = true;
  }

  function pintarDestino(tipo, x, y) {
    const canvas = canvasVivo();
    const modelo = modeloVivo;
    const linea = document.getElementById("previa-destino-linea");
    const hueco = document.getElementById("previa-destino-hueco");
    if (!canvas || !modelo || !linea || !hueco) { ocultarDestino(); return null; }
    const caja = cajaDeCanvas(canvas, modelo);
    if (!caja.valida) { ocultarDestino(); return null; }
    const destino = destinoDeSoltar(tipo, x, y);
    if (!destino.ok) { ocultarDestino(); return destino; }
    // el canvas puede tener borde: su caja de cliente empieza en `clientLeft/clientTop`
    const ox = canvas.offsetLeft + canvas.clientLeft;
    const oy = canvas.offsetTop + canvas.clientTop;
    // el indicador sigue la misma caja del pintor que el hit-test y el contorno: X con `escala` e Y
    // con `escalaY`, que no coinciden cuando el lienzo no guarda la proporción de la pantalla
    const aPx = (mx, my) => ({
      x: ox + caja.x + mx * caja.escala,
      y: oy + caja.y + my * escalaYDe(caja),
    });
    const tamano = tamanoDeTipo(tipo) || { ancho: 48, alto: 24 };
    if (destino.forma === "linea") {
      const padre = destino.padre;
      const pad = destino.padding;
      const hijos = hijosDelModelo(padre);
      const r = padre.rect;
      // el hermano de referencia es el que se quedará detrás del nuevo; si no hay, el último. La
      // línea mide lo que mide ese hermano, no el contenedor entero.
      const ref = destino.indice < hijos.length ? hijos[destino.indice]
        : (hijos.length ? hijos[hijos.length - 1] : null);
      if (destino.vertical) {
        const yModelo = destino.indice < hijos.length && ref && ref.rect
          ? ref.rect.y
          : (ref && ref.rect ? ref.rect.y + ref.rect.alto : r.y + pad.arriba);
        const xIni = ref && ref.rect ? ref.rect.x : r.x + pad.izq;
        const ancho = ref && ref.rect ? ref.rect.ancho
          : Math.min(tamano.ancho, Math.max(8, r.ancho - pad.izq - pad.der));
        const desde = aPx(xIni, yModelo);
        const hasta = aPx(xIni + ancho, yModelo);
        linea.style.left = Math.round(desde.x) + "px";
        linea.style.top = Math.round(desde.y - 1) + "px";
        linea.style.width = Math.max(2, Math.round(hasta.x - desde.x)) + "px";
        linea.style.height = "3px";
      } else {
        const xModelo = destino.indice < hijos.length && ref && ref.rect
          ? ref.rect.x
          : (ref && ref.rect ? ref.rect.x + ref.rect.ancho : r.x + pad.izq);
        const yIni = ref && ref.rect ? ref.rect.y : r.y + pad.arriba;
        const alto = ref && ref.rect ? ref.rect.alto
          : Math.min(tamano.alto, Math.max(8, r.alto - pad.arriba - pad.abajo));
        const desde = aPx(xModelo, yIni);
        const hasta = aPx(xModelo, yIni + alto);
        linea.style.left = Math.round(desde.x - 1) + "px";
        linea.style.top = Math.round(desde.y) + "px";
        linea.style.width = "3px";
        linea.style.height = Math.max(2, Math.round(hasta.y - desde.y)) + "px";
      }
      linea.hidden = false;
      hueco.hidden = true;
      return destino;
    }
    const padre = destino.padre;
    const pad = destino.padding;
    const mx = padre.rect.x + pad.izq + destino.margen.izquierda;
    const my = padre.rect.y + pad.arriba + destino.margen.arriba;
    const p = aPx(mx, my);
    // recortado al canvas: el hueco no se sale por la derecha ni por abajo, así se ve dónde
    // termina el elemento y no parece un marco que llega hasta el final
    const anchoMax = Math.max(8, ox + canvas.clientWidth - p.x);
    const altoMax = Math.max(8, oy + canvas.clientHeight - p.y);
    const ancho = Math.max(8, Math.min(Math.round(tamano.ancho * caja.escala), Math.round(anchoMax)));
    const alto = Math.max(8,
      Math.min(Math.round(tamano.alto * escalaYDe(caja)), Math.round(altoMax)));
    hueco.style.left = Math.round(p.x) + "px";
    hueco.style.top = Math.round(p.y) + "px";
    hueco.style.width = ancho + "px";
    hueco.style.height = alto + "px";
    hueco.hidden = false;
    linea.hidden = true;
    return destino;
  }

  function fantasmaDePaleta(tipo) {
    if (!conDocumento()) return null;
    const caja = document.createElement("div");
    caja.className = "previa-arrastre-fantasma";
    caja.textContent = String(tipo);
    caja.setAttribute("aria-hidden", "true");
    document.body.appendChild(caja);
    return caja;
  }

  function moverFantasma(fantasma, x, y) {
    if (!fantasma) return;
    fantasma.style.left = Math.round(x) + "px";
    fantasma.style.top = Math.round(y) + "px";
  }

  function estaSobreCanvas(clientX, clientY) {
    const canvas = canvasVivo();
    if (!canvas) return false;
    const r = canvas.getBoundingClientRect();
    return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  }

  function limpiarArrastrePaleta(a) {
    if (a && a.fantasma && a.fantasma.parentNode) a.fantasma.parentNode.removeChild(a.fantasma);
    if (a && a.boton) a.boton.classList.remove("arrastrando");
    if (conDocumento()) document.body.classList.remove("arrastrando-paleta");
    const canvas = canvasVivo();
    if (canvas) canvas.classList.remove("previa-canvas-recibiendo");
    ocultarDestino();
  }

  function soltarPaleta(tipo, clientX, clientY) {
    const canvas = canvasVivo();
    const modelo = modeloVivo;
    if (!canvas || !modelo) {
      avisarEdicion("No hay un layout dibujado sobre el que soltar.");
      return false;
    }
    if (!estaSobreCanvas(clientX, clientY)) {
      avisarEdicion("Suelta " + tipo + " sobre el dibujo del layout.");
      return false;
    }
    const p = puntoModelo(canvas, modelo, { clientX, clientY });
    if (!p) return false;
    return anadirEn(tipo, p.x, p.y);
  }

  // Un solo gesto con puntero: se distingue del clic por el umbral. El fantasma, la marca del
  // canvas y la clase del botón son la realimentación; el documento solo cambia al soltar.
  function conectarPaletaArrastre() {
    const paleta = document.getElementById("previa-paleta");
    if (!paleta) return;
    paleta.addEventListener("click", (e) => {
      // el clic que acompaña a un arrastre no añade además al final
      if (!suprimirClicPaleta || Date.now() - suprimirClicPaleta > 600) return;
      suprimirClicPaleta = 0;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    paleta.addEventListener("pointerdown", (e) => {
      if (!editando || (typeof e.button === "number" && e.button !== 0)) return;
      const boton = e.target && typeof e.target.closest === "function"
        ? e.target.closest("button[data-tipo]") : null;
      if (!boton || boton.disabled) return;
      const motivo = motivoNoEditable();
      if (motivo) { avisarEdicion(motivo); return; }
      arrastrePaleta = {
        tipo: boton.dataset.tipo, boton, x0: e.clientX, y0: e.clientY, activo: false, fantasma: null,
      };
    });
    document.addEventListener("pointermove", (e) => {
      if (!arrastrePaleta) return;
      if (!arrastrePaleta.activo) {
        if (Math.abs(e.clientX - arrastrePaleta.x0) < UMBRAL_PALETA &&
            Math.abs(e.clientY - arrastrePaleta.y0) < UMBRAL_PALETA) return;
        arrastrePaleta.activo = true;
        arrastrePaleta.fantasma = fantasmaDePaleta(arrastrePaleta.tipo);
        arrastrePaleta.boton.classList.add("arrastrando");
        document.body.classList.add("arrastrando-paleta");
        try { arrastrePaleta.boton.setPointerCapture(e.pointerId); } catch (err) { /* puntero sintético */ }
      }
      moverFantasma(arrastrePaleta.fantasma, e.clientX, e.clientY);
      const canvas = canvasVivo();
      const dentroCanvas = estaSobreCanvas(e.clientX, e.clientY);
      // el indicador usa las mismas coordenadas del modelo y la misma lógica que el soltar; no se
      // marca todo el canvas, que parecía un marco sin final: el hueco acotado es la señal
      if (dentroCanvas && canvas && modeloVivo) {
        const p = puntoModelo(canvas, modeloVivo, { clientX: e.clientX, clientY: e.clientY });
        if (p) pintarDestino(arrastrePaleta.tipo, p.x, p.y);
        else ocultarDestino();
      } else {
        ocultarDestino();
      }
      e.preventDefault();
    });
    document.addEventListener("pointerup", (e) => {
      if (!arrastrePaleta) return;
      const a = arrastrePaleta;
      arrastrePaleta = null;
      limpiarArrastrePaleta(a);
      if (!a.activo) return; // fue un clic: lo atiende el manejador del botón
      suprimirClicPaleta = Date.now();
      soltarPaleta(a.tipo, e.clientX, e.clientY);
    });
    document.addEventListener("pointercancel", () => {
      if (!arrastrePaleta) return;
      limpiarArrastrePaleta(arrastrePaleta);
      arrastrePaleta = null;
    });
  }

  function borrarSeleccion() {
    if (!seleccion) {
      avisarEdicion("Selecciona un elemento del dibujo para borrarlo.");
      return false;
    }
    const motivo = motivoNoEditable();
    if (motivo) { avisarEdicion(motivo); return false; }
    if (!seleccion.length) {
      avisarEdicion("La raíz no se borra: la actividad necesita una vista para setContentView.");
      return false;
    }
    const nodo = nodoPorRuta(modeloVivo.raiz, seleccion);
    const etiqueta = etiquetaDe(nodo);
    const r = borrarElemento(String(editor.texto()), seleccion);
    if (!r.ok) { avisarEdicion("No se pudo borrar: " + r.error); return false; }
    seleccion = null;
    notaEdicion = "";
    clavePropiedades = "";
    return aplicarXml(r.xml, "Borrado " + etiqueta + ".");
  }

  // --- la ficha de propiedades ---------------------------------------------------------------
  // Los campos se crean con `createElement` y se rellenan con `value`/`textContent`: el texto del
  // layout es dato, nunca marcado. Un cambio de propiedad se aplica con `escribirPropiedad` y el
  // mismo `aplicarXml` del resto del modo editar, así que entra en el undo tree y el canvas se
  // repinta sin compilar y sin tocar `#ultimo-codigo`.
  function campoDePropiedad(def, valor) {
    if (def.tipo === "imagen") return campoImagen(def, valor);
    const caja = document.createElement("label");
    caja.className = "previa-propiedad" +
      (def.tipo === "texto" || def.tipo === "gravedad" ? " previa-propiedad-ancha" : "");
    const etiqueta = document.createElement("span");
    etiqueta.className = "previa-propiedad-etiqueta";
    etiqueta.textContent = def.etiqueta;
    const campo = document.createElement("input");
    campo.type = "text";
    campo.className = "previa-propiedad-campo";
    campo.value = valor == null ? "" : String(valor);
    campo.setAttribute("data-propiedad", def.nombre);
    campo.setAttribute("aria-label", def.etiqueta + " (" + def.nombre + ")");
    campo.setAttribute("title", def.ayuda);
    campo.setAttribute("placeholder", def.ayuda);
    campo.setAttribute("autocomplete", "off");
    campo.setAttribute("spellcheck", "false");
    const listas = {
      dimension: "previa-valores-dimension",
      medida: "previa-valores-medida",
      color: "previa-valores-color",
      gravedad: "previa-valores-gravedad",
      booleano: "previa-valores-booleano",
      orientacion: "previa-valores-orientacion",
    };
    if (listas[def.tipo]) campo.setAttribute("list", listas[def.tipo]);
    // `change` se dispara al salir del campo o con Enter: un cambio por pulsación llenaría el undo
    // tree de pasos y robaría el foco en cada letra.
    campo.addEventListener("change", () => aplicarPropiedad(def.nombre, campo.value, campo));
    campo.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      campo.blur();
    });
    caja.appendChild(etiqueta);
    caja.appendChild(campo);
    return caja;
  }

  // El tipo del layout raíz. `RelativeLayout` se ofrece para poder rechazarlo con su nombre y su
  // motivo, no porque `cambiarTipoRaiz` lo acepte.
  function campoRaiz(tipoActual) {
    const caja = document.createElement("label");
    caja.className = "previa-propiedad previa-propiedad-ancha";
    const etiqueta = document.createElement("span");
    etiqueta.className = "previa-propiedad-etiqueta";
    etiqueta.textContent = "Tipo de layout raíz";
    const select = document.createElement("select");
    select.className = "previa-propiedad-campo";
    select.setAttribute("data-raiz-tipo", "1");
    select.setAttribute("aria-label", "Tipo de layout raíz");
    for (const opcion of tiposRaizDisponibles()) {
      const opt = document.createElement("option");
      opt.value = opcion.tipo;
      opt.textContent = opcion.tipo + (opcion.disponible ? "" : " (no disponible)");
      if (!opcion.disponible) opt.title = opcion.motivo;
      if (opcion.tipo === tipoActual) opt.selected = true;
      select.appendChild(opt);
    }
    select.addEventListener("change", () => cambiarRaiz(select.value));
    caja.appendChild(etiqueta);
    caja.appendChild(select);
    return caja;
  }

  function aplicarPropiedad(nombre, valor, campo) {
    const motivo = motivoNoEditable();
    if (motivo) {
      avisarEdicion(motivo);
      actualizarPropiedades(true);
      return false;
    }
    const r = escribirPropiedad(String(editor.texto()), seleccion, nombre, valor);
    if (!r.ok) {
      avisarEdicion("No se pudo cambiar " + nombre + ": " + r.error);
      actualizarPropiedades(true);
      if (campo && typeof campo.focus === "function") campo.focus();
      return false;
    }
    if (!r.cambio) {
      actualizarPropiedades(false);
      return false;
    }
    const cambiado = aplicarXml(r.xml, "Cambiado " + nombre + " a «" + r.valor + "».",
      { enfocar: false });
    // el foco vuelve al campo (no al canvas): se sigue editando la misma ficha
    if (campo && typeof campo.focus === "function" && document.contains(campo)) {
      campo.focus();
      if (campo.type === "text" && typeof campo.setSelectionRange === "function") {
        try { campo.setSelectionRange(campo.value.length, campo.value.length); } catch (e) { /* sin foco */ }
      }
    }
    if (!cambiado) actualizarPropiedades(false);
    return cambiado;
  }

  function cambiarRaiz(tipo) {
    const motivo = motivoNoEditable();
    if (motivo) {
      avisarEdicion(motivo);
      actualizarPropiedades(true);
      return false;
    }
    const r = cambiarTipoRaiz(String(editor.texto()), tipo);
    if (!r.ok) {
      avisarEdicion("No se cambió el tipo de layout: " + r.error);
      actualizarPropiedades(true);
      return false;
    }
    if (!r.cambio) {
      actualizarPropiedades(false);
      return false;
    }
    const cambiado = aplicarXml(r.xml, "Layout raíz cambiado a " + r.tipo + ".", { enfocar: false });
    actualizarPropiedades(true);
    return cambiado;
  }

  // --- imágenes de un ImageView / ImageButton --------------------------------------------------
  // El fichero viaja del usuario al OPFS del propio proyecto: no hay red. Se guarda en
  // `res/drawable/<nombre>.<ext>` y el XML recibe `@drawable/<nombre>` con el mismo
  // `escribirPropiedad` que el resto de campos, así que el cambio es mínimo y entra en el historial
  // del diseñador.
  const EXTENSIONES_IMAGEN = [".png", ".jpg", ".jpeg", ".webp"];
  // La lista viaja en `layout-editor.js` (datos puros, probados en `prueba.js`); aquí solo se pinta.
  const ICONOS_SISTEMA = iconosSistema();
  let campoImagenActivo = null;

  function nodoImagen(nodo) {
    return !!nodo && /^Image/.test(String(nodo.tipo || ""));
  }

  // Los nodos con `android:src`. Para un `@drawable/…` del proyecto se lee el PNG del OPFS y se
  // decodifica con `createImageBitmap`; `@android:drawable/…` vive en el jar, no en el proyecto, y
  // se queda como marcador con su nombre (frontera escrita en la ficha).
  function nodosConRecurso(modelo) {
    const salida = [];
    const recorrer = (nodo) => {
      if (!nodo || typeof nodo !== "object") return;
      if (typeof nodo.recurso === "string" && nodo.recurso) salida.push(nodo);
      for (const hijo of Array.isArray(nodo.hijos) ? nodo.hijos : []) recorrer(hijo);
    };
    if (modelo && modelo.raiz) recorrer(modelo.raiz);
    return salida;
  }

  async function cargarImagenes(modelo) {
    if (!modelo || typeof createImageBitmap !== "function" || !hospedador || !hospedador.bytes) return;
    for (const nodo of nodosConRecurso(modelo)) {
      const m = /^@drawable\/([A-Za-z_][A-Za-z0-9_]*)$/.exec(String(nodo.recurso || ""));
      if (!m) continue;
      const clave = "@drawable/" + m[1];
      if (!imagenes.has(clave)) {
        let bitmap = null;
        for (const ext of EXTENSIONES_IMAGEN) {
          try {
            const bytes = await hospedador.bytes(carpeta + "/res/drawable/" + m[1] + ext);
            if (bytes && bytes.length) {
              bitmap = await createImageBitmap(new Blob([bytes]));
              break;
            }
          } catch (e) { /* sin fichero o formato que el navegador no lee */ }
        }
        imagenes.set(clave, bitmap || null);
      }
      nodo.imagen = imagenes.get(clave);
    }
  }

  // `apkc preview` decodifica los drawables con `png.Decode`, que rechaza JPG y WebP. La ficha de
  // importación acepta esos formatos porque el navegador sí los decodifica al dibujarlos, así que
  // lo que se ve en «Vista previa» no aparecía en «Emulador». Convertir aquí con canvas y
  // `toBlob("image/png")` deja siempre un PNG estándar en el APK: sin red, sin dependencias y sin
  // tocar el decodificador de Go. El nombre del recurso no cambia: solo cambian los bytes y la
  // extensión del fichero escrito.
  async function pngDeImagen(bytes) {
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
    let bitmap;
    try {
      bitmap = await createImageBitmap(new Blob([bytes]));
    } catch (e) {
      return null;
    }
    try {
      const lienzo = document.createElement("canvas");
      lienzo.width = Math.max(1, bitmap.width || 1);
      lienzo.height = Math.max(1, bitmap.height || 1);
      const contexto = lienzo.getContext("2d");
      if (!contexto) return null;
      contexto.drawImage(bitmap, 0, 0);
      const png = await new Promise((resuelve) => lienzo.toBlob(resuelve, "image/png"));
      if (!png) return null;
      const convertidos = new Uint8Array(await png.arrayBuffer());
      return convertidos.length ? convertidos : null;
    } catch (e) {
      return null;
    } finally {
      if (bitmap && typeof bitmap.close === "function") bitmap.close();
    }
  }

  function nombreDeDrawable(nombre) {
    let base = String(nombre || "imagen").replace(/\.[^.]+$/, "").toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    if (!/^[a-z_]/.test(base)) base = "imagen_" + base;
    return base.slice(0, 48) || "imagen";
  }

  async function nombreDrawableLibre(base, extension) {
    for (let n = 0; n < 100; n++) {
      const nombre = n ? base + "_" + (n + 1) : base;
      let ocupado = false;
      // un `drawable/<nombre>.xml` (vector) ocupa el mismo nombre de recurso que el PNG nuevo
      for (const ext of EXTENSIONES_IMAGEN.concat([".xml"])) {
        try {
          const bytes = await hospedador.bytes(carpeta + "/res/drawable/" + nombre + ext);
          if (bytes && bytes.length) { ocupado = true; break; }
        } catch (e) { /* no existe */ }
      }
      if (!ocupado) return { nombre, ruta: carpeta + "/res/drawable/" + nombre + extension };
    }
    return { nombre: base, ruta: carpeta + "/res/drawable/" + base + extension };
  }

  async function importarImagen(archivo, campo) {
    const motivo = motivoNoEditable();
    if (motivo) { avisarEdicion(motivo); return false; }
    const nodo = modeloVivo && seleccion ? nodoPorRuta(modeloVivo.raiz, seleccion) : null;
    if (!nodoImagen(nodo)) {
      avisarEdicion("Selecciona un ImageView o un ImageButton para darle una imagen.");
      return false;
    }
    if (!archivo || !/^image\//.test(String(archivo.type || ""))) {
      avisarEdicion("El fichero tiene que ser una imagen (PNG, JPG o WebP).");
      return false;
    }
    let bytes;
    try {
      bytes = new Uint8Array(await archivo.arrayBuffer());
    } catch (e) {
      avisarEdicion("No se pudo leer la imagen.");
      return false;
    }
    if (!bytes.length) { avisarEdicion("La imagen está vacía."); return false; }
    // Convertir antes de elegir nombre: el fichero que entra en el proyecto es siempre un PNG
    // decodificable por el emulador, venga el original en JPG, WebP o PNG.
    const png = await pngDeImagen(bytes);
    if (!png) {
      avisarEdicion("No se pudo convertir la imagen a PNG: el emulador solo lee PNG.");
      return false;
    }
    const extension = ".png";
    // Elegir un nombre libre y escribir la imagen van bajo el mismo bloqueo: dos ventanas que
    // importen a la vez no pueden escoger el mismo `res/drawable/<nombre>` y pisarse el PNG.
    const { libre, escrito } = await bloquear(async () => {
      const elegido = await nombreDrawableLibre(nombreDeDrawable(archivo.name), extension);
      const r = await hospedador.escribir(elegido.ruta, png);
      return { libre: elegido, escrito: r };
    });
    if (escrito && escrito.tipo === "error") {
      avisarEdicion("No se pudo guardar la imagen: " + escrito.error);
      return false;
    }
    const valor = "@drawable/" + libre.nombre;
    imagenes.delete(valor);
    try { await hospedador.refrescar(carpeta + "/res"); } catch (e) { /* el árbol se refresca al compilar */ }
    return aplicarPropiedad("android:src", valor, campo);
  }

  function abrirSelectorImagen(campo) {
    const archivo = document.getElementById("previa-imagen-archivo");
    if (!archivo) return;
    campoImagenActivo = campo;
    archivo.value = "";
    archivo.click();
  }

  // El campo de imagen: el texto con `android:src`, el botón de fichero, el selector de iconos del
  // sistema y una nota que dice qué se dibuja de verdad y qué es un marcador.
  function campoImagen(def, valor) {
    const caja = document.createElement("fieldset");
    caja.className = "previa-propiedad previa-propiedad-ancha previa-imagen";
    const leyenda = document.createElement("legend");
    leyenda.className = "previa-propiedad-etiqueta";
    leyenda.textContent = def.etiqueta;
    const fila = document.createElement("div");
    fila.className = "previa-imagen-fila";
    const campo = document.createElement("input");
    campo.type = "text";
    campo.className = "previa-propiedad-campo";
    campo.value = valor == null ? "" : String(valor);
    campo.setAttribute("data-propiedad", def.nombre);
    campo.setAttribute("aria-label", "Arrastra una imagen o pulsa Elegir fichero");
    campo.setAttribute("title", def.ayuda);
    campo.setAttribute("placeholder", "@drawable/foto o @android:drawable/ic_delete");
    campo.setAttribute("autocomplete", "off");
    campo.setAttribute("spellcheck", "false");
    campo.addEventListener("change", () => aplicarPropiedad(def.nombre, campo.value, campo));
    campo.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      campo.blur();
    });
    const elegir = document.createElement("button");
    elegir.type = "button";
    elegir.className = "previa-paleta-boton";
    elegir.textContent = "Elegir fichero";
    elegir.setAttribute("role", "button");
    elegir.setAttribute("aria-label", "Arrastra una imagen o pulsa Elegir fichero");
    elegir.setAttribute("title", "Importa una imagen al proyecto y la usa en este nodo");
    elegir.addEventListener("click", (e) => {
      e.preventDefault();
      abrirSelectorImagen(campo);
    });
    fila.appendChild(campo);
    fila.appendChild(elegir);
    const iconos = document.createElement("select");
    iconos.className = "previa-propiedad-campo";
    iconos.setAttribute("data-icono-sistema", "1");
    iconos.setAttribute("aria-label", "Iconos del sistema disponibles en API 34");
    const vacio = document.createElement("option");
    vacio.value = "";
    vacio.textContent = "Icono del sistema…";
    iconos.appendChild(vacio);
    for (const nombre of ICONOS_SISTEMA) {
      const opcion = document.createElement("option");
      opcion.value = "@android:drawable/" + nombre;
      opcion.textContent = nombre;
      iconos.appendChild(opcion);
    }
    iconos.value = ICONOS_SISTEMA.some((n) => campo.value === "@android:drawable/" + n)
      ? campo.value : "";
    iconos.addEventListener("change", () => {
      if (!iconos.value) return;
      campo.value = iconos.value;
      aplicarPropiedad(def.nombre, iconos.value, campo);
    });
    const nota = document.createElement("span");
    nota.className = "previa-imagen-nota";
    nota.textContent = "Los PNG importados se dibujan de verdad; los iconos del sistema, como " +
      "marcador con su nombre (las variantes blancas/negras/grises no existen como recurso " +
      "público en API 34).";
    caja.appendChild(leyenda);
    caja.appendChild(fila);
    caja.appendChild(iconos);
    caja.appendChild(nota);
    return caja;
  }

  // --- el visor de jerarquía ------------------------------------------------------------------
  function claveDeRuta(ruta) {
    return (Array.isArray(ruta) ? ruta : []).join("/");
  }

  function rutaDeClave(clave) {
    return String(clave) === "" ? [] : String(clave).split("/").map((n) => Number(n));
  }

  function actualizarJerarquia(force) {
    const caja = el("previa-jerarquia");
    if (!caja) return;
    const lista = el("previa-jerarquia-lista");
    if (!lista) return;
    const boton = el("previa-jerarquia-alternar");
    const abierta = !!editando && jerarquiaVisible;
    if (boton) {
      boton.setAttribute("aria-pressed", abierta ? "true" : "false");
      boton.classList.toggle("activa", abierta);
    }
    caja.hidden = !abierta || !modeloVivo;
    if (!abierta || !modeloVivo) {
      lista.replaceChildren();
      claveJerarquia = "";
      return;
    }
    const filas = [];
    const recorrer = (nodo, ruta, prof) => {
      const hijos = hijosDelModelo(nodo);
      filas.push({ ruta: ruta.slice(), prof, tipo: String(nodo.tipo || "vista"), id: nodo.id || "",
        hijos: hijos.length });
      if (jerarquiaPlegada.has(claveDeRuta(ruta))) return;
      hijos.forEach((hijo, i) => recorrer(hijo, ruta.concat(i), prof + 1));
    };
    recorrer(modeloVivo.raiz, [], 0);
    const clave = JSON.stringify([filas.map((f) => [f.ruta, f.tipo, f.id, f.hijos]),
      [...jerarquiaPlegada].sort()]);
    if (force || clave !== claveJerarquia) {
      claveJerarquia = clave;
      const fragmento = document.createDocumentFragment();
      for (const fila of filas) {
        const li = document.createElement("li");
        li.className = "previa-jerarquia-fila";
        li.style.paddingLeft = (6 + fila.prof * 10) + "px";
        const rotulo = fila.tipo + " · " + (fila.id || "(sin id)");
        if (fila.hijos) {
          const plegada = jerarquiaPlegada.has(claveDeRuta(fila.ruta));
          const flecha = document.createElement("button");
          flecha.type = "button";
          flecha.className = "previa-jerarquia-flecha";
          flecha.textContent = plegada ? "▸" : "▾";
          flecha.setAttribute("aria-expanded", plegada ? "false" : "true");
          flecha.setAttribute("aria-label", (plegada ? "Desplegar " : "Plegar ") + rotulo);
          flecha.addEventListener("click", (e) => {
            e.preventDefault();
            const k = claveDeRuta(fila.ruta);
            if (jerarquiaPlegada.has(k)) jerarquiaPlegada.delete(k);
            else jerarquiaPlegada.add(k);
            actualizarJerarquia(true);
          });
          li.appendChild(flecha);
        } else {
          const hueco = document.createElement("span");
          hueco.className = "previa-jerarquia-hueco";
          hueco.setAttribute("aria-hidden", "true");
          li.appendChild(hueco);
        }
        const nodoBoton = document.createElement("button");
        nodoBoton.type = "button";
        nodoBoton.className = "previa-jerarquia-nodo";
        nodoBoton.dataset.ruta = claveDeRuta(fila.ruta);
        nodoBoton.textContent = rotulo;
        nodoBoton.setAttribute("aria-label", "Seleccionar " + rotulo);
        nodoBoton.addEventListener("click", () => {
          seleccionar(rutaDeClave(nodoBoton.dataset.ruta));
          const canvas = canvasVivo();
          if (canvas && typeof canvas.focus === "function") canvas.focus();
        });
        li.appendChild(nodoBoton);
        fragmento.appendChild(li);
      }
      lista.replaceChildren(fragmento);
    }
    const activa = seleccion ? claveDeRuta(seleccion) : null;
    for (const nodoBoton of lista.querySelectorAll("button[data-ruta]")) {
      const esActiva = activa !== null && nodoBoton.dataset.ruta === activa;
      nodoBoton.classList.toggle("activa", esActiva);
      nodoBoton.setAttribute("aria-current", esActiva ? "true" : "false");
    }
  }

  function seleccionarPadre() {
    if (!seleccion) return false;
    if (!seleccion.length) { avisarEdicion("La raíz no tiene padre."); return false; }
    seleccionar(seleccion.slice(0, -1));
    const canvas = canvasVivo();
    if (canvas && typeof canvas.focus === "function") canvas.focus();
    return true;
  }

  function actualizarPropiedades(force) {
    const seccion = el("previa-propiedades");
    if (!seccion) return;
    const campos = el("previa-propiedades-campos");
    const titulo = el("previa-propiedades-titulo");
    const vacio = el("previa-propiedades-vacio");
    if (!campos) return;
    const nodo = editando && modeloVivo && seleccion ? nodoPorRuta(modeloVivo.raiz, seleccion) : null;
    // La ficha es del nodo seleccionado: aparece al seleccionarlo y desaparece al soltarlo (Esc, el
    // botón de cerrar o un clic en el hueco). No ocupa sitio: es una capa sobre el dibujo.
    seccion.hidden = !nodo;
    if (!nodo) {
      campos.replaceChildren();
      clavePropiedades = "";
      if (vacio) vacio.hidden = true;
      if (titulo) titulo.textContent = "Propiedades";
      const padreVacio = el("previa-propiedades-padre");
      if (padreVacio) padreVacio.disabled = true;
      const canvasSin = canvasVivo();
      if (canvasSin) {
        canvasSin.setAttribute("aria-label", "Dibujo del layout del editor, sin compilar");
        canvasSin.setAttribute("role", "img");
      }
      return;
    }
    const raiz = seleccion.length === 0;
    const botonPadre = el("previa-propiedades-padre");
    if (botonPadre) botonPadre.disabled = raiz;
    // el canvas se anuncia distinto cuando el nodo seleccionado admite una imagen: ahí también se
    // puede soltar un fichero, y un lector de pantalla tiene que saberlo
    const canvasVista = canvasVivo();
    if (canvasVista) {
      const imagen = nodoImagen(nodo);
      canvasVista.setAttribute("aria-label", imagen
        ? "Arrastra una imagen o pulsa Elegir fichero para el " + String(nodo.tipo)
        : "Dibujo del layout del editor, sin compilar");
      canvasVista.setAttribute("role", imagen ? "button" : "img");
    }
    if (titulo) {
      titulo.textContent = raiz
        ? "Propiedades del layout raíz (" + etiquetaDe(nodo) + ")"
        : "Propiedades de " + etiquetaDe(nodo);
    }
    if (vacio) vacio.hidden = true;
    const texto = editor && typeof editor.texto === "function" ? String(editor.texto()) : "";
    const leido = leerPropiedades(texto, seleccion);
    if (!leido.ok) {
      campos.replaceChildren();
      clavePropiedades = "";
      return;
    }
    const clave = JSON.stringify([seleccion, leido.tipo, leido.raiz]);
    if (force || clave !== clavePropiedades) {
      clavePropiedades = clave;
      campos.replaceChildren();
      if (raiz) campos.appendChild(campoRaiz(leido.tipo));
      for (const def of leido.propiedades) {
        campos.appendChild(campoDePropiedad(def, leido.valores[def.nombre] || ""));
      }
      return;
    }
    // sin cambiar de nodo: se refrescan los valores, menos el campo que tiene el foco
    for (const campo of campos.querySelectorAll("[data-propiedad]")) {
      if (document.activeElement === campo) continue;
      const v = leido.valores[campo.getAttribute("data-propiedad")];
      if (typeof v === "string" && campo.value !== v) campo.value = v;
    }
    const select = campos.querySelector("[data-raiz-tipo]");
    if (select && document.activeElement !== select) select.value = leido.tipo;
  }

  function canvasVivo() {
    return conDocumento() ? document.getElementById("previa-vivo-canvas") : null;
  }

  function cajaDeCanvas(canvas, modelo) {
    return escalaPara(modelo, canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height);
  }

  function puntoDePuntero(canvas, evento) {
    const r = canvas.getBoundingClientRect();
    // el canvas tiene borde de 1 px: `clientWidth`/`clientHeight` no lo cuentan y `rect` sí
    return puntoDePunteroEn(r, canvas.clientWidth, canvas.clientHeight, evento.clientX, evento.clientY);
  }

  function puntoModelo(canvas, modelo, evento) {
    const caja = cajaDeCanvas(canvas, modelo);
    if (!caja.valida) return null;
    const dp = puntoModeloEnCaja(caja, puntoDePuntero(canvas, evento));
    return dp ? { ...dp, caja } : null;
  }

  function dibujarContorno(canvas, caja, rect, guiones) {
    if (!canvas || !canvas.getContext || !caja || !caja.valida || !rect) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = canvas.clientWidth ? canvas.width / canvas.clientWidth : 1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = colorTema("--acento", "#007acc");
    ctx.lineWidth = 2;
    ctx.setLineDash(guiones ? [4, 3] : []);
    const x = caja.x + rect.x * caja.escala;
    const y = caja.y + rect.y * escalaYDe(caja);
    const ancho = Math.max(1, rect.ancho * caja.escala);
    const alto = Math.max(1, rect.alto * escalaYDe(caja));
    ctx.strokeRect(x + 1, y + 1, Math.max(1, ancho - 2), Math.max(1, alto - 2));
    ctx.restore();
  }

  // Durante el arrastre se dibuja el contorno del nodo desplazado: es la única realimentación que
  // necesita el dedo o el ratón, y no toca el documento hasta soltar.
  function dibujarFantasma(dx, dy) {
    const canvas = canvasVivo();
    if (!canvas || !modeloVivo || !arrastreNodo) return;
    const nodo = nodoPorRuta(modeloVivo.raiz, arrastreNodo.ruta);
    if (!nodo || !nodo.rect) return;
    pintarVivo();
    const caja = cajaDeCanvas(canvas, modeloVivo);
    dibujarContorno(canvas, caja, {
      x: nodo.rect.x + dx, y: nodo.rect.y + dy, ancho: nodo.rect.ancho, alto: nodo.rect.alto,
    }, true);
  }

  function moverNodo(ruta, dx, dy) {
    const motivo = motivoNoEditable();
    if (motivo) { avisarEdicion(motivo); return false; }
    if (!Array.isArray(ruta) || !ruta.length) {
      avisarEdicion("La raíz no se mueve: no tiene padre en el layout.");
      return false;
    }
    const modelo = modeloVivo;
    const nodo = nodoPorRuta(modelo.raiz, ruta);
    const rutaPadre = ruta.slice(0, -1);
    const padre = nodoPorRuta(modelo.raiz, rutaPadre);
    if (!nodo || !nodo.rect || !padre || !padre.rect) return false;
    const texto = String(editor.texto());
    if (contenedorDe(padre) === "lineal") {
      // Un layout lineal coloca en orden: mover es reordenar los hijos en el XML.
      const vertical = atributoLocal(padre.atributos, "orientation") !== "horizontal";
      const otros = (padre.hijos || [])
        .map((hijo, i) => ({ nodo: hijo, ruta: rutaPadre.concat(i) }))
        .filter((x) => x.ruta.join("/") !== ruta.join("/"));
      const centro = (x) => {
        const r = x.nodo.rect || { x: 0, y: 0, ancho: 0, alto: 0 };
        return vertical ? r.y + r.alto / 2 : r.x + r.ancho / 2;
      };
      const objetivo = vertical
        ? nodo.rect.y + nodo.rect.alto / 2 + dy
        : nodo.rect.x + nodo.rect.ancho / 2 + dx;
      let indice = 0;
      for (const x of otros) if (centro(x) < objetivo) indice++;
      const r = reordenarHijo(texto, ruta, indice);
      if (!r.ok) { avisarEdicion("No se pudo mover: " + r.error); return false; }
      if (!r.cambio) { avisarEdicion("El elemento ya está en esa posición."); return false; }
      seleccion = r.ruta;
      notaEdicion = "";
      return aplicarXml(r.xml, "Movido " + etiquetaDe(nodo) + " a la posición " +
        (r.ruta[r.ruta.length - 1] + 1) + ".");
    }
    // Un marco coloca por gravedad y márgenes: se fijan margen izquierdo y superior respecto al
    // contenido del padre (y se quita `layout_gravity`, que anularía el margen).
    const pad = paddingDe(padre);
    const izquierda = Math.max(0, nodo.rect.x - (padre.rect.x + pad.izq) + dx);
    const arriba = Math.max(0, nodo.rect.y - (padre.rect.y + pad.arriba) + dy);
    const r = moverEnMarco(texto, ruta, { izquierda, arriba });
    if (!r.ok) { avisarEdicion("No se pudo mover: " + r.error); return false; }
    if (!r.cambio) { avisarEdicion("El margen no cambia."); return false; }
    return aplicarXml(r.xml, "Movido " + etiquetaDe(nodo) + " a " + Math.round(izquierda) +
      "dp de margen izquierdo y " + Math.round(arriba) + "dp de superior.");
  }

  function soltarCanvas(e) {
    if (!arrastreNodo) return;
    const a = arrastreNodo;
    arrastreNodo = null;
    if (!a.movido) return;
    const canvas = canvasVivo();
    const modelo = modeloVivo;
    if (!canvas || !modelo) return;
    const caja = cajaDeCanvas(canvas, modelo);
    if (!caja.valida) return;
    const r = canvas.getBoundingClientRect();
    const factor = r.width > 0 && canvas.clientWidth ? canvas.clientWidth / r.width : 1;
    moverNodo(a.ruta, ((e.clientX - a.x0) * factor) / caja.escala,
      ((e.clientY - a.y0) * factor) / escalaYDe(caja));
  }

  function conectarCanvasEditable() {
    const canvas = canvasVivo();
    if (!canvas) return;
    canvas.addEventListener("pointerdown", (e) => {
      if (!editando || (typeof e.button === "number" && e.button !== 0)) return;
      // El pintor trabaja sobre una copia preparada (lineas medidas) y traslada el dibujo la
      // bajada del decor. Seleccionar sobre el modelo crudo hacía que el centro pintado de un
      // boton seleccionara la raiz y que la ultima linea de un TextView partido quedaria fuera.
      const modelo = canvas.__modeloPintado || modeloVivo;
      if (!modelo) { avisarEdicion(motivoNoEditable()); return; }
      const p = puntoModelo(canvas, modelo, e);
      if (!p) return;
      const golpe = golpeEn(modelo, p.x, p.y - bajadaDe(canvas));
      seleccionar(golpe ? golpe.ruta : null);
      if (typeof canvas.focus === "function") canvas.focus();
      e.preventDefault();
      // la raíz se selecciona, pero no se arrastra: no tiene padre
      if (!golpe || !golpe.ruta.length) return;
      arrastreNodo = { ruta: golpe.ruta, x0: e.clientX, y0: e.clientY, movido: false };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* puntero sintético */ }
    });
    // el movimiento y el soltar se siguen en el documento: el puntero puede salir del canvas
    document.addEventListener("pointermove", (e) => {
      if (!arrastreNodo) return;
      const dx = e.clientX - arrastreNodo.x0;
      const dy = e.clientY - arrastreNodo.y0;
      if (!arrastreNodo.movido && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      arrastreNodo.movido = true;
      if (!modeloVivo) return;
      const caja = cajaDeCanvas(canvas, canvas.__modeloPintado || modeloVivo);
      if (!caja.valida) return;
      const r = canvas.getBoundingClientRect();
      const factor = r.width > 0 && canvas.clientWidth ? canvas.clientWidth / r.width : 1;
      dibujarFantasma((dx * factor) / caja.escala, (dy * factor) / escalaYDe(caja));
      e.preventDefault();
    });
    document.addEventListener("pointerup", soltarCanvas);
    document.addEventListener("pointercancel", () => { arrastreNodo = null; });
  }

  // Soltar un fichero sobre una superficie del emulador. Un `.apk` abre esa app en el emulador desde
  // cualquiera de los tres canvas, por la misma ruta aislada y con el mismo mensaje. Durante
  // `dragover` el navegador no deja leer el nombre del fichero (solo los tipos), así que aquí se
  // acepta cualquier `Files` y el `drop` decide: una imagen solo va al ImageView seleccionado del
  // canvas editable, así que en las demás superficies se ignora.
  function conectarSoltarCanvas(canvas, { editable = false } = {}) {
    if (!canvas) return;
    ponerPistaSoltar(canvas, canvas.title);
    const archivosDeArrastre = (e) => (e.dataTransfer && e.dataTransfer.files
      ? Array.from(e.dataTransfer.files) : []);
    canvas.addEventListener("dragover", (e) => {
      if (!e.dataTransfer) return;
      const tipos = Array.from(e.dataTransfer.types || []);
      if (tipos.indexOf("Files") < 0) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      canvas.classList.add("previa-canvas-recibiendo");
    });
    canvas.addEventListener("dragleave", () => canvas.classList.remove("previa-canvas-recibiendo"));
    canvas.addEventListener("drop", (e) => {
      canvas.classList.remove("previa-canvas-recibiendo");
      // el navegador no puede quedarse el fichero: sin esto, soltarlo fuera de su rama lo abre como
      // documento y saca al usuario del editor sin guardar (el convenio de deps.js)
      e.preventDefault();
      const archivos = archivosDeArrastre(e);
      const archivo = archivos[0];
      if (!archivo) return;
      const atenderPrimero = () => {
        if (esArchivoAAB(archivo)) {
          abrirAABSoltado(archivo).catch((err) => {
            mensajeEmulador("no se pudo convertir el AAB soltado: " +
              (err && err.message ? err.message : err));
          });
          return;
        }
        if (esArchivoApk(archivo)) {
          abrirApkSoltada(archivo).catch((err) => {
            mensajeEmulador("no se pudo cargar el apk soltado: " +
              (err && err.message ? err.message : err));
          });
          return;
        }
        if (esArchivoDex(archivo)) {
          const superficie = SUPERFICIES.find((s) =>
            s.canvasRender === canvas.id || s.canvasVivo === canvas.id);
          intercambiarDexSoltado(archivo, superficie ? superficie.id : "panel").catch((err) => {
            mensajeEmulador("no se pudo intercambiar el dex soltado: " +
              (err && err.message ? err.message : err));
          });
          return;
        }
        if (!editable || !editando) return;
        const nodo = seleccion && modeloVivo ? nodoPorRuta(modeloVivo.raiz, seleccion) : null;
        if (!nodoImagen(nodo)) return;
        const campo = document.querySelector(
          '#previa-propiedades-campos [data-propiedad="android:src"]');
        importarImagen(archivo, campo)
          .catch((e) => falloSilencioso("importar la imagen soltada", e));
      };
      atenderPrimero();
      if (archivos.length > 1) {
        // Antes solo entraba `files[0]` y los demás desaparecían sin una palabra. El swap y la
        // apertura de un apk trabajan de uno en uno (el guion del preview se repite entero), así
        // que se dice qué se atiende y qué se ignora en vez de tragárselo. El aviso va DESPUÉS del
        // primer fichero: su rechazo repinta la línea de estado y la lista, y borraría este texto.
        const sobran = archivos.slice(1).map((f) => "«" + (f.name || "sin nombre") + "»");
        const texto = "uno por vez: se atiende «" + (archivo.name || "el primer fichero") + "» y se " +
          (sobran.length === 1 ? "ignora " + sobran[0] : "ignoran " + sobran.join(", "));
        mensajeEmulador(texto);
        registrarSwap(texto, "aviso");
      }
    });
    // el resultado de una carga se queda en el marco hasta que el usuario pulsa el emulador: el
    // overlay no captura el puntero, así que este `pointerdown` es el que lo retira
    canvas.addEventListener("pointerdown", () => cerrarProgresoApk());
  }

  // Engancha el soltar en las tres superficies una sola vez: si un id se repite o `iniciar()` se
  // vuelve a llamar, el mismo canvas no acumula manejadores duplicados.
  const soltablesConectados = new Set();
  const canvasesConSoltar = new WeakSet();
  function conectarSoltarApk() {
    if (!conDocumento()) return;
    for (const id of CANVAS_SOLTABLES) {
      if (soltablesConectados.has(id)) continue;
      const canvas = document.getElementById(id);
      if (!canvas || canvasesConSoltar.has(canvas)) continue;
      soltablesConectados.add(id);
      canvasesConSoltar.add(canvas);
      conectarSoltarCanvas(canvas, { editable: id === "previa-vivo-canvas" });
    }
  }

  function conectarSelectorPaquete() {
    if (!conDocumento()) return;
    const input = document.getElementById("abrir-paquete-emulador");
    if (!input) return;
    for (const id of ["previa-abrir-paquete", "vista-abrir-paquete"]) {
      const boton = document.getElementById(id);
      if (boton) boton.addEventListener("click", () => input.click());
    }
    input.addEventListener("change", () => {
      const archivo = input.files && input.files[0];
      input.value = "";
      if (!archivo) return;
      if (esArchivoAAB(archivo)) {
        abrirAABSoltado(archivo).catch((err) => mensajeEmulador(
          "no se pudo convertir el AAB: " + (err && err.message ? err.message : err)));
      } else if (esArchivoApk(archivo)) {
        abrirApkSoltada(archivo).catch((err) => mensajeEmulador(
          "no se pudo abrir el APK: " + (err && err.message ? err.message : err)));
      } else {
        mensajeEmulador("elige un archivo .apk o .aab");
      }
    });
  }

  function pintarEstadoPerfilSistema(nombre = "") {
    const activo = typeof perfilSistema === "string" && perfilSistema !== "";
    for (const prefijo of ["previa", "vista"]) {
      const boton = document.getElementById(prefijo + "-perfil-sistema");
      const quitar = document.getElementById(prefijo + "-perfil-sistema-quitar");
      const estado = document.getElementById(prefijo + "-perfil-sistema-estado");
      if (boton) {
        boton.textContent = activo ? "Cambiar perfil Android" : "Perfil Android";
        boton.title = activo ? "Reemplazar el paquete ZIP de bibliotecas Android del sistema"
          : "Cargar un paquete ZIP de bibliotecas Android del sistema";
      }
      if (quitar) quitar.hidden = !activo;
      if (estado) estado.textContent = activo
        ? "Perfil cargado" + (nombre ? ": " + nombre : "; se aplica al reiniciar el preview")
        : "Perfil predeterminado";
    }
  }

  function conectarPerfilSistema() {
    if (!conDocumento()) return;
    const input = document.getElementById("previa-perfil-sistema-archivo");
    if (!input) return;
    pintarEstadoPerfilSistema();
    for (const prefijo of ["previa", "vista"]) {
      const boton = document.getElementById(prefijo + "-perfil-sistema");
      const quitar = document.getElementById(prefijo + "-perfil-sistema-quitar");
      if (boton) boton.addEventListener("click", () => input.click());
      if (quitar) quitar.addEventListener("click", async () => {
        if (pulsando) return;
        perfilSistema = "";
        borrarClave(CLAVE_PERFIL_SISTEMA);
        try { await hospedador.limpiar(RUTA_PERFIL_SISTEMA); } catch (e) { /* el archivo puede no existir */ }
        pintarEstadoPerfilSistema();
        reiniciarGuion(false, "perfil Android");
        if (apkActual) await ejecutarPreviewDe(apkActual);
      });
    }
    input.addEventListener("change", async () => {
      const archivo = input.files && input.files[0];
      input.value = "";
      if (!archivo) return;
      if (pulsando) {
        mensajeEmulador("espera a que termine la ejecución actual antes de cambiar el perfil Android");
        return;
      }
      if (!archivo.name.toLowerCase().endsWith(".zip") || archivo.size <= 0 ||
          archivo.size > MAX_PERFIL_SISTEMA_BYTES) {
        mensajeEmulador("el perfil Android debe ser un ZIP de hasta " +
          Math.floor(MAX_PERFIL_SISTEMA_BYTES / (1024 * 1024)) + " MiB");
        return;
      }
      try {
        const bytes = new Uint8Array(await archivo.arrayBuffer());
        const escrito = await hospedador.escribir(RUTA_PERFIL_SISTEMA, bytes);
        if (!escrito || escrito.ok === false) {
          throw new Error((escrito && escrito.error) || "no se pudo guardar el perfil en OPFS");
        }
        perfilSistema = RUTA_PERFIL_SISTEMA;
        guardarClave(CLAVE_PERFIL_SISTEMA, perfilSistema);
        pintarEstadoPerfilSistema(archivo.name);
        reiniciarGuion(false, "perfil Android");
        if (apkActual) await ejecutarPreviewDe(apkActual);
      } catch (error) {
        mensajeEmulador("no se pudo cargar el perfil Android: " +
          (error && error.message ? error.message : error));
      }
    });
  }

  // Supr borra y Esc suelta, solo con el modo editar y una selección. Esc también cierra la ficha
  // desde dentro de un campo (es un panel superpuesto, no una columna). Se ignoran las
  // combinaciones con Ctrl/Alt/Meta: el autocompletado, `Ctrl+Mayús+P`, `Ctrl+G` y la búsqueda
  // siguen siendo del editor.
  function conectarTecladoEditable() {
    document.addEventListener("keydown", (e) => {
      if (!editando || !seleccion) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const destino = e.target;
      const esCampo = destino && (destino.tagName === "TEXTAREA" || destino.tagName === "INPUT" ||
        destino.tagName === "SELECT" || destino.isContentEditable);
      const enFicha = destino && typeof destino.closest === "function" &&
        !!destino.closest("#previa-propiedades");
      if (e.key === "Escape") {
        // en la ficha sí cierra; en los demás campos, Esc es de su dueño (búsqueda, paleta de
        // comandos, autocompletado) y no se toca
        if (esCampo && !enFicha) return;
        e.preventDefault();
        seleccionar(null);
        if (esCampo) {
          const canvas = canvasVivo();
          if (canvas && typeof canvas.focus === "function") canvas.focus();
        }
        return;
      }
      if (esCampo) return;
      if (e.key === "Delete") {
        e.preventDefault();
        borrarSeleccion();
      }
    });
  }

  function aplicarEditable(valor) {
    const activo = !!valor && visible;
    if (activo && modo !== "vivo") aplicarModo("vivo", true);
    editando = activo;
    arrastreNodo = null;
    if (arrastrePaleta) { limpiarArrastrePaleta(arrastrePaleta); arrastrePaleta = null; }
    suprimirClicPaleta = 0;
    if (!editando) { seleccion = null; notaEdicion = ""; clavePropiedades = ""; }
    const boton = document.getElementById("previa-modo-editar");
    if (boton) {
      boton.classList.toggle("activo", editando);
      boton.setAttribute("aria-pressed", String(editando));
    }
    const canvas = canvasVivo();
    if (canvas) canvas.classList.toggle("editable", editando);
    const flotante = el("previa-flotante");
    if (flotante) flotante.classList.toggle("editando", editando);
    ocultarDestino();
    actualizarPaleta();
    actualizarEstadoEdicion();
    actualizarPropiedades(true);
    actualizarHistorialDiseno();
    actualizarJerarquia(true);
    if (visible && modo === "vivo") {
      pintarVivo();
      if (editando) programarVivo(0);
    }
  }

  // Plegar la paleta o la ficha deja solo su cabecera: el dibujo recupera el espacio que tapaba la
  // capa, sin mover el canvas (la capa no participa en el reparto).
  function conectarPlegables() {
    const pares = [
      { contenedor: "previa-paleta", boton: "previa-paleta-plegar", que: "la paleta" },
      { contenedor: "previa-propiedades", boton: "previa-propiedades-plegar", que: "las propiedades" },
    ];
    for (const par of pares) {
      const contenedor = document.getElementById(par.contenedor);
      const boton = document.getElementById(par.boton);
      if (!contenedor || !boton) continue;
      boton.addEventListener("click", () => {
        const plegada = contenedor.dataset.plegada !== "1";
        contenedor.dataset.plegada = plegada ? "1" : "0";
        boton.setAttribute("aria-expanded", plegada ? "false" : "true");
        boton.title = (plegada ? "Desplegar " : "Plegar ") + par.que;
        boton.setAttribute("aria-label", boton.title);
      });
    }
  }

  // Atajos del DISEÑADOR. Solo con el lápiz encendido y con el foco dentro del panel de la vista
  // previa (canvas, ficha, paleta), de la miniatura flotante (hija directa de `body`) o en el
  // cuerpo: ahí Ctrl+Z no debe llegar al historial de texto del editor de código (ni al undo
  // nativo del navegador, que reescribía el XML a espaldas del modelo). Con el foco en el editor
  // de código o en la búsqueda, la combinación es suya. Un solo escucha en el documento: la
  // superficie se decide con `closest`, sin añadir otro listener por ventana.
  function conectarAtajosDiseno() {
    const enDiseno = (nodo) => !!(nodo && typeof nodo.closest === "function" &&
      nodo.closest("#previa-lateral, #previa-flotante"));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && arrastreEjecucion) {
        const a=arrastreEjecucion; arrastreEjecucion=null;
        try { if (a.canvas.hasPointerCapture(a.id)) a.canvas.releasePointerCapture(a.id); } catch (_) {}
        estadoEdicionEjecucion("Arrastre cancelado.");
        programarPintado(); e.preventDefault(); e.stopPropagation(); return;
      }
      if (!editando || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const tecla = String(e.key || "").toLowerCase();
      if (tecla !== "z" && tecla !== "y") return;
      const destino = e.target;
      const enPanel = enDiseno(destino);
      const enCuerpo = destino === document.body || destino === document.documentElement;
      const focoEnPanel = enDiseno(document.activeElement);
      if (!enPanel && !enCuerpo && !focoEnPanel) return;
      e.preventDefault();
      e.stopPropagation();
      if (tecla === "y" || (tecla === "z" && e.shiftKey)) rehacerDiseno();
      else deshacerDiseno();
    }, true);
  }

  // Separate mode: editing the displayed guest never sends input to the app.
  // The current XML buffer is reparsed for every selection and every write.
  function fuenteEnEjecucion() {
    if (!edicionEjecucion || !puedeIntercambiarRecursos(edicionEjecucion.sesion, edicionEjecucion.paquete) ||
        !estadoPestana?.ruta || typeof editor?.texto !== "function") return null;
    const ruta = estadoPestana.ruta;
    if (ruta !== edicionEjecucion.ruta || relativa(ruta) !== layoutDelModelo()) return null;
    const texto = String(editor.texto());
    const fuente = modeloDeLayout(texto, { layout: ruta });
    return fuente.ok ? { texto, modelo: fuente.modelo } : null;
  }

  function estadoEdicionEjecucion(texto) {
    const estado = el("previa-editar-ejecucion-estado");
    if (estado) estado.textContent = texto;
  }

  function cerrarEdicionEjecucion() {
    edicionEjecucion = null;
    arrastreEjecucion = null;
    const boton = el("previa-editar-ejecucion");
    const panel = el("previa-propiedades-ejecucion");
    if (boton) boton.setAttribute("aria-pressed", "false");
    if (panel) panel.hidden = true;
    programarPintado();
  }

  function iniciarEdicionEjecucion() {
    if (edicionEjecucion) { cerrarEdicionEjecucion(); return; }
    const paquete = modeloActual()?.paquete;
    const ruta = estadoPestana?.ruta;
    if (!ruta || !puedeIntercambiarRecursos(idSesion, paquete) || relativa(ruta) !== layoutDelModelo()) {
      mensajeVistaPreviaRender("Abre el XML del layout del proyecto que se está ejecutando.");
      return;
    }
    cerrarCampoTexto();
    edicionEjecucion = { sesion: idSesion, paquete, ruta, objetivo: null };
    if (!fuenteEnEjecucion()) { cerrarEdicionEjecucion(); mensajeVistaPreviaRender("Corrige el XML antes de editar."); return; }
    el("previa-editar-ejecucion").setAttribute("aria-pressed", "true");
    el("previa-propiedades-ejecucion").hidden = false;
    seleccionarEnEjecucion(null);
    programarPintado();
  }

  function seleccionarEnEjecucion(golpe) {
    if (!edicionEjecucion) return;
    edicionEjecucion.objetivo = null;
    const lista = el("previa-editar-ejecucion-propiedad"), valor = el("previa-editar-ejecucion-valor");
    const cambiar = el("previa-editar-ejecucion-cambiar");
    lista.replaceChildren(); valor.value = ""; cambiar.disabled = lista.disabled = valor.disabled = true;
    const fuente = fuenteEnEjecucion();
    const ruta = fuente && rutaEditableEmulador(fuente.modelo, modeloActual(), golpe);
    if (!ruta) { estadoEdicionEjecucion("Selecciona una vista con id XML único o una vista sin id en un árbol coincidente; los toques no llegan a la app."); return; }
    const propiedades = leerPropiedades(fuente.texto, ruta);
    if (!propiedades.ok) return;
    // Resource-only edits must not rename an id used by compiled guest bytecode.
    const defs = propiedades.propiedades.filter(d => !d.inactiva && d.nombre !== "android:id" && d.tipo !== "imagen");
    for (const d of defs) {
      const opt = document.createElement("option"); opt.value = d.nombre; opt.textContent = d.etiqueta; lista.appendChild(opt);
    }
    if (!defs.length) return;
    edicionEjecucion.objetivo = { id: golpe.id || "", tipo: golpe.tipo,
      ruta: Array.isArray(golpe.ruta) ? golpe.ruta.slice() : null };
    edicionEjecucion.valores = propiedades.valores;
    valor.value = propiedades.valores[lista.value] || "";
    cambiar.disabled = lista.disabled = valor.disabled = false;
    estadoEdicionEjecucion((golpe.id || "Vista sin id") + ": cambia una propiedad o arrastra; luego pulsa Aplicar XML.");
    programarPintado();
  }

  function rectEnEjecucion(canvas, objetivo) {
    const espacio = canvas.__espacio, modelo = canvas.__modeloPintado;
    if (!espacio || !modelo || !objetivo) return null;
    const rects = rectsEscalados(modelo, espacio.ancho, espacio.alto, null,
      desplazamientoDe(canvas), desplazamientoXDe(canvas));
    const encontrados = rects.filter(r => r.id === objetivo.id && r.tipo === objetivo.tipo &&
      (!Array.isArray(objetivo.ruta) || JSON.stringify(r.ruta) === JSON.stringify(objetivo.ruta)));
    return encontrados.length === 1 ? encontrados[0] : null;
  }

  // The same insertion index is used to draw the prospective slot and commit
  // the edit. No XML/guest mutation occurs during movement.
  function destinoLinealEjecucion(canvas, a, plan, dx, dy) {
    if (!plan || plan.padre.tipo !== "LinearLayout") return null;
    const espacio=canvas.__espacio, modelo=canvas.__modeloPintado;
    if (!espacio || !modelo) return null;
    const rects=rectsEscalados(modelo,espacio.ancho,espacio.alto,null,
      desplazamientoDe(canvas),desplazamientoXDe(canvas));
    const uno = n => {
      const rs=rects.filter(r=>r.id===n.id&&r.tipo===n.tipo);
      return rs.length===1 ? rs[0] : null;
    };
    const origin=uno(a.objetivo);
    const hermanos=(plan.padreGuest.hijos||[]).filter(h=>h.id!==a.objetivo.id).map(uno);
    if (!origin || hermanos.some(r=>!r)) return null;
    const vertical=atributoLocal(plan.padre.atributos,"orientation")!=="horizontal";
    const centro=vertical?origin.y+origin.alto/2+dy:origin.x+origin.ancho/2+dx;
    const indice=hermanos.filter(r=>(vertical?r.y+r.alto/2:r.x+r.ancho/2)<centro).length;
    if (!hermanos.length || indice===plan.ruta.at(-1)) return {indice,marca:null};
    const anterior=hermanos[indice-1], siguiente=hermanos[indice];
    const referencia=siguiente||anterior;
    const limite=vertical?(siguiente?.y ?? anterior.y+anterior.alto):(siguiente?.x ?? anterior.x+anterior.ancho);
    // A line and narrow translucent space indicate exactly which sibling
    // boundary will receive the element, independently of the moving outline.
    return {indice,marca:vertical?
      {x:referencia.x,y:limite-3,ancho:referencia.ancho,alto:6}:
      {x:limite-3,y:referencia.y,ancho:6,alto:referencia.alto}};
  }

  function marcarEdicionEjecucion(canvas) {
    const r = rectEnEjecucion(canvas, edicionEjecucion?.objetivo);
    if (!r) return;
    const ctx = canvas.getContext("2d"), esp = canvas.__espacio;
    const arrastre = arrastreEjecucion;
    const dx = arrastre ? arrastre.dx * esp.ancho / arrastre.rect.width : 0;
    const dy = arrastre ? arrastre.dy * esp.alto / arrastre.rect.height : 0;
    ctx.save();
    ctx.setTransform(canvas.width/esp.ancho,0,0,canvas.height/esp.alto,0,0);
    const acento=colorTema("--acento", "#007acc");
    ctx.strokeStyle=acento; ctx.lineWidth=2;
    if (arrastre && Math.hypot(arrastre.dx,arrastre.dy)>=5) {
      if (arrastre.sesion===idSesion && arrastre.guest===modeloActual() && String(editor.texto())===arrastre.texto) {
        const destino=destinoLinealEjecucion(canvas,arrastre,arrastre.plan,dx,dy);
        if (destino?.marca) {
          const m=destino.marca, y=m.y+bajadaDe(canvas);
          ctx.fillStyle=acento; ctx.globalAlpha=.28;
          ctx.fillRect(m.x,y,m.ancho,m.alto);
          ctx.globalAlpha=1;
          ctx.fillRect(m.x+(m.ancho<=6?2:0),y+(m.alto<=6?2:0),
            m.ancho<=6?2:m.ancho,m.alto<=6?2:m.alto);
          canvas.__destinoArrastreEjecucion={indice:destino.indice,...m};
        }
      }
      ctx.setLineDash([4,3]);
      ctx.fillStyle=acento;ctx.globalAlpha=.12;
      ctx.fillRect(r.x+dx,r.y+bajadaDe(canvas)+dy,r.ancho,r.alto);
      ctx.globalAlpha=1;
    }
    ctx.strokeRect(r.x+dx+1,r.y+bajadaDe(canvas)+dy+1,Math.max(1,r.ancho-2),Math.max(1,r.alto-2));
    ctx.restore();
  }

  function validarArrastreEjecucion(f,guest,objetivo,avisar=false) {
    const ruta=rutaEditableEmulador(f.modelo,guest,objetivo);
    const rutaGuest=rutaEditableEmulador(guest,f.modelo,objetivo);
    if (!ruta?.length || !rutaGuest?.length) return null;
    const padre=nodoPorRuta(f.modelo.raiz,ruta.slice(0,-1));
    const padreGuest=nodoPorRuta(guest.raiz,rutaGuest.slice(0,-1));
    const nodoGuest=nodoPorRuta(guest.raiz,rutaGuest);
    if (!padre || !padreGuest || padre.tipo!==padreGuest.tipo ||
        (ruta.length!==1 || rutaGuest.length!==1) && (!padre.id || padre.id!==padreGuest.id) ||
        !nodoGuest?.rect) return null;
    const ids=n=>(n.hijos||[]).map(h=>h.id||"");
    const fids=ids(padre), gids=ids(padreGuest);
    if (fids.some(id=>!id) || new Set(fids).size!==fids.length ||
        JSON.stringify(fids)!==JSON.stringify(gids)) {
      if(avisar)estadoEdicionEjecucion("No se mueve: los hijos del XML no coinciden de forma única con la app.");
      return null;
    }
    return {ruta,padre,padreGuest,nodoGuest};
  }

  function iniciarArrastreEjecucion(canvas,e) {
    const f = fuenteEnEjecucion(), objetivo = edicionEjecucion?.objetivo;
    if (arrastreEjecucion || !f || !objetivo || !rectEnEjecucion(canvas,objetivo)) return;
    const guest=modeloActual(),plan=validarArrastreEjecucion(f,guest,objetivo);
    if (!plan) return;
    const rect = canvas.getBoundingClientRect();
    if (!(rect.width>0 && rect.height>0)) return;
    arrastreEjecucion = { id:e.pointerId, x:e.clientX, y:e.clientY, dx:0, dy:0,
      objetivo:{...objetivo}, texto:f.texto, sesion:idSesion, canvas, rect, guest, plan };
    try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* browser may decline */ }
  }

  function soltarArrastreEjecucion(e) {
    const a=arrastreEjecucion; arrastreEjecucion=null; programarPintado();
    if (!a || a.sesion!==idSesion || Math.hypot(e.clientX-a.x,e.clientY-a.y)<5) return;
    e.preventDefault();
    const f=fuenteEnEjecucion(), guest=modeloActual();
    if (!f || f.texto!==a.texto || guest!==a.guest) return; // never commit a stale marker
    const plan=validarArrastreEjecucion(f,guest,a.objetivo,true);
    if(!plan)return;
    const {ruta,padre,padreGuest,nodoGuest}=plan;
    const canvas=a.canvas,esp=canvas.__espacio;
    const caja=canvas.getBoundingClientRect(), pantalla=guest.pantalla;
    if (!esp || !pantalla || !(caja.width>0 && caja.height>0)) return;
    const dx=(e.clientX-a.x)*pantalla.ancho/a.rect.width;
    const dy=(e.clientY-a.y)*pantalla.alto/a.rect.height;
    let r;
    if (padre.tipo==="LinearLayout") {
      const destino=destinoLinealEjecucion(canvas,a,plan,
        (e.clientX-a.x)*esp.ancho/a.rect.width,(e.clientY-a.y)*esp.alto/a.rect.height);
      if (!destino) return;
      r=reordenarHijo(f.texto,ruta,destino.indice);
    } else if (padre.tipo==="FrameLayout" && padreGuest.rect) {
      const pad=paddingDe(padre);
      r=moverEnMarco(f.texto,ruta,{
        izquierda:Math.max(0,nodoGuest.rect.x-padreGuest.rect.x-pad.izq+dx),
        arriba:Math.max(0,nodoGuest.rect.y-padreGuest.rect.y-pad.arriba+dy)});
    } else {
      estadoEdicionEjecucion("Arrastre disponible en LinearLayout y FrameLayout con ids únicos.");return;
    }
    if (!r?.ok) { estadoEdicionEjecucion(r?.error||"No se pudo mover el elemento.");return; }
    if (r.cambio) {
      aplicarXml(r.xml,"",{enfocar:false});
      estadoEdicionEjecucion("Posición XML modificada. Pulsa Aplicar XML para actualizar el emulador.");
    }
  }

  function cambiarEnEjecucion() {
    const fuente = fuenteEnEjecucion(), objetivo = edicionEjecucion?.objetivo;
    const ruta = fuente && rutaEditableEmulador(fuente.modelo, modeloActual(), objetivo);
    if (!ruta) { seleccionarEnEjecucion(null); return; }
    const lista = el("previa-editar-ejecucion-propiedad"), valor = el("previa-editar-ejecucion-valor");
    const props = leerPropiedades(fuente.texto, ruta);
    if (!props.ok || !props.propiedades.some(d => d.nombre === lista.value && !d.inactiva &&
        d.nombre !== "android:id" && d.tipo !== "imagen")) return;
    const resultado = escribirPropiedad(fuente.texto, ruta, lista.value, valor.value);
    if (!resultado.ok) { estadoEdicionEjecucion(resultado.error); return; }
    if (resultado.cambio) aplicarXml(resultado.xml, "", { enfocar: false });
    edicionEjecucion.valores = leerPropiedades(resultado.xml, ruta).valores;
    estadoEdicionEjecucion("XML modificado. Pulsa Aplicar XML para actualizar recursos sin reiniciar.");
  }

  function conectarEdicionEjecucion() {
    const boton = el("previa-editar-ejecucion");
    if (!boton) return;
    boton.addEventListener("click", iniciarEdicionEjecucion);
    el("previa-editar-ejecucion-cambiar").addEventListener("click", cambiarEnEjecucion);
    el("previa-editar-ejecucion-propiedad").addEventListener("change", e => {
      el("previa-editar-ejecucion-valor").value = edicionEjecucion?.valores?.[e.target.value] || "";
    });
  }

  function conectarEditable() {
    conectarEdicionEjecucion();
    const boton = document.getElementById("previa-modo-editar");
    if (boton) boton.addEventListener("click", () => aplicarEditable(!editando));
    if (conDocumento()) {
      for (const b of document.querySelectorAll("#previa-paleta button[data-tipo]")) {
        b.addEventListener("click", () => anadir(b.dataset.tipo));
      }
      const deshacerBoton = document.getElementById("previa-editar-deshacer");
      if (deshacerBoton) deshacerBoton.addEventListener("click", () => deshacerDiseno());
      const rehacerBoton = document.getElementById("previa-editar-rehacer");
      if (rehacerBoton) rehacerBoton.addEventListener("click", () => rehacerDiseno());
      for (const idBorrar of ["previa-editar-eliminar", "previa-propiedades-eliminar"]) {
        const borrar = document.getElementById(idBorrar);
        if (borrar) borrar.addEventListener("click", () => borrarSeleccion());
      }
      const padre = document.getElementById("previa-propiedades-padre");
      if (padre) padre.addEventListener("click", () => seleccionarPadre());
      const alternarJerarquia = document.getElementById("previa-jerarquia-alternar");
      if (alternarJerarquia) alternarJerarquia.addEventListener("click", () => {
        jerarquiaVisible = !jerarquiaVisible;
        actualizarJerarquia(true);
      });
      const cerrarJerarquia = document.getElementById("previa-jerarquia-cerrar");
      if (cerrarJerarquia) cerrarJerarquia.addEventListener("click", () => {
        jerarquiaVisible = false;
        actualizarJerarquia(true);
      });
      const archivoImagen = document.getElementById("previa-imagen-archivo");
      if (archivoImagen) archivoImagen.addEventListener("change", () => {
        const f = archivoImagen.files && archivoImagen.files[0];
        const campo = campoImagenActivo || document.querySelector(
          '#previa-propiedades-campos [data-propiedad="android:src"]');
        if (f) importarImagen(f, campo).catch((e) => falloSilencioso("importar la imagen elegida", e));
        archivoImagen.value = "";
      });
      const cerrarPropiedades = document.getElementById("previa-propiedades-cerrar");
      if (cerrarPropiedades) {
        cerrarPropiedades.addEventListener("click", () => {
          seleccionar(null);
          const canvas = canvasVivo();
          if (canvas && typeof canvas.focus === "function") canvas.focus();
        });
      }
      conectarPlegables();
      conectarPaletaArrastre();
      conectarAtajosDiseno();
    }
    conectarCanvasEditable();
    conectarSoltarApk();
    conectarSelectorPaquete();
    conectarPerfilSistema();
    conectarTecladoEditable();
  }

  // --- arranque -----------------------------------------------------------------------------
  // --- secciones del emulador ---------------------------------------------------------------
  // Pulsar, Registro, consola de la app y Terminal son cuatro pestañas en cada superficie, como
  // las del panel inferior de compilación. Alternar solo cambia `hidden`: el contenido y el scroll
  // de cada panel se conservan.
  const seccion = { panel: SECCION_POR_DEFECTO, vista: SECCION_POR_DEFECTO };

  function aplicarSeccion(indice, valor, persistir) {
    const grupo = SECCIONES[indice];
    if (!grupo) return;
    const elegida = Object.prototype.hasOwnProperty.call(grupo.paneles, valor) ? valor : SECCION_POR_DEFECTO;
    for (const [clave, idBoton] of Object.entries(grupo.botones)) {
      const boton = el(idBoton);
      if (!boton) continue;
      const activo = clave === elegida;
      boton.classList.toggle("activo", activo);
      boton.setAttribute("aria-selected", activo ? "true" : "false");
      boton.tabIndex = activo ? 0 : -1;
    }
    for (const [clave, idPanel] of Object.entries(grupo.paneles)) {
      const panel = el(idPanel);
      if (panel) panel.hidden = clave !== elegida;
    }
    if (indice === 0) seccion.panel = elegida; else seccion.vista = elegida;
    if (persistir) guardarClave(grupo.clave, elegida);
  }

  function conectarSecciones() {
    SECCIONES.forEach((grupo, indice) => {
      const claves = Object.keys(grupo.botones);
      for (const clave of claves) {
        const boton = el(grupo.botones[clave]);
        if (!boton) continue;
        boton.addEventListener("click", () => aplicarSeccion(indice, clave, true));
        // role="tab" obliga a recorrer las pestañas con las flechas, Home y End
        boton.addEventListener("keydown", (e) => {
          if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const actual = claves.indexOf(clave);
          const destino = e.key === "Home" ? 0
            : e.key === "End" ? claves.length - 1
              : e.key === "ArrowRight" ? (actual + 1) % claves.length
                : (actual - 1 + claves.length) % claves.length;
          aplicarSeccion(indice, claves[destino], true);
          const siguiente = el(grupo.botones[claves[destino]]);
          if (siguiente) siguiente.focus();
        });
      }
      aplicarSeccion(indice, leerClave(grupo.clave, SECCION_POR_DEFECTO), false);
    });
  }

  // --- miniatura flotante ---------------------------------------------------------------------
  function esMovilPrevia() {
    return !!(typeof matchMedia === "function" &&
      matchMedia("(max-width: 760px), (pointer: coarse)").matches);
  }

  // Lista blanca con `Object.hasOwn`: una preferencia sembrada (`__proto__`, `constructor`) o
  // corrupta no gana; cae al defecto igual que en `temas.js`.
  function leerDeLista(clave, permitidos, defecto) {
    try {
      const almacen = almacenDe(clave);
      const valor = almacen ? almacen.getItem(clave) : null;
      return valor !== null && Object.hasOwn(permitidos, valor) ? valor : defecto;
    } catch (e) {
      return defecto;
    }
  }

  function numeroFlotante(valor, defecto, minimo, maximo) {
    const numero = Number(valor);
    return Number.isFinite(numero) && numero >= minimo && numero <= maximo
      ? Math.round(numero) : defecto;
  }

  function anchoVisibleFlotante() {
    if (typeof visualViewport !== "undefined" && visualViewport && visualViewport.width > 0) {
      return visualViewport.width;
    }
    return typeof innerWidth === "number" ? innerWidth : 0;
  }

  function aplicarTamanoFlotante(persistir) {
    const nodo = el("previa-flotante");
    if (!nodo) return;
    nodo.style.inlineSize = flotanteTamano + "px";
    const esquina = el("previa-flotante-esquina");
    if (esquina) esquina.setAttribute("aria-valuenow", String(flotanteTamano));
    if (persistir) guardarClave(CLAVE_FLOTANTE_TAMANO, String(flotanteTamano));
  }

  function aplicarPosicionFlotante(persistir) {
    const nodo = el("previa-flotante");
    if (!nodo) return;
    nodo.style.insetInlineEnd = "calc(env(safe-area-inset-right, 0px) + " +
      (8 + flotanteDesplazamiento) + "px)";
    if (persistir) guardarClave(CLAVE_FLOTANTE_POSICION, String(flotanteDesplazamiento));
  }

  // El nodo va anclado arriba: solo se recorta el eje horizontal contra el ancho visible, sin
  // clamp vertical ni `--movil-nav-alto` (esa variable no existe en escritorio).
  function reclampFlotante() {
    const ancho = anchoVisibleFlotante();
    if (!ancho) return;
    const maximo = Math.max(0, Math.floor(ancho - flotanteTamano - 16));
    flotanteDesplazamiento = Math.min(maximo, Math.max(0, flotanteDesplazamiento));
    aplicarPosicionFlotante(false);
  }

  function sincronizarPanelConFlotante() {
    // «En vez de» es una opción de escritorio: el panel se oculta sin borrarse del DOM y el
    // botón de siempre refleja que no está desplegado.
    const enVez = flotanteModo === "en-vez" && !esMovilPrevia() && flotanteActivo;
    const oculto = !visible || enVez;
    const marco = marcoPanel();
    const panel = el("previa-lateral");
    const separador = el("separador-previa");
    if (marco) marco.hidden = oculto;
    if (panel) panel.hidden = oculto;
    if (separador) separador.hidden = oculto;
    const boton = el("previa-alternar");
    if (boton) boton.setAttribute("aria-expanded", String(!oculto));
  }

  function aplicarFlotante(persistir) {
    const nodo = el("previa-flotante");
    const alternar = el("previa-flotante-alternar");
    const enVez = el("previa-flotante-en-vez");
    const minimizar = el("previa-flotante-minimizar");
    const restaurar = el("previa-flotante-restaurar");
    if (nodo) {
      nodo.hidden = !flotanteActivo;
      nodo.classList.toggle("minimizada", !!flotanteMinimizado);
      nodo.classList.toggle("editando", !!editando);
      nodo.style.setProperty("--previa-flotante-opacidad", flotanteOpacidad);
    }
    if (alternar) {
      alternar.setAttribute("aria-pressed", String(!!flotanteActivo));
      alternar.classList.toggle("activo", !!flotanteActivo);
    }
    if (enVez) enVez.setAttribute("aria-pressed", String(flotanteModo === "en-vez"));
    if (minimizar) minimizar.setAttribute("aria-pressed", String(!!flotanteMinimizado));
    if (restaurar) {
      restaurar.hidden = !flotanteMinimizado;
      restaurar.setAttribute("aria-expanded", String(!!flotanteActivo && !flotanteMinimizado));
      restaurar.setAttribute("aria-pressed", String(!!flotanteMinimizado));
    }
    aplicarTamanoFlotante(false);
    aplicarPosicionFlotante(false);
    sincronizarPanelConFlotante();
    if (persistir) {
      guardarClave(CLAVE_FLOTANTE, flotanteActivo ? "activo" : "inactivo");
      guardarClave(CLAVE_FLOTANTE_MODO, flotanteModo);
    }
    if (flotanteActivo && !flotanteMinimizado) pintarVivo();
  }

  function conectarMiniatura() {
    conectarEnfoqueFlotante("miniatura", el("previa-flotante"));
    const alternar = el("previa-flotante-alternar");
    if (alternar) alternar.addEventListener("click", () => {
      flotanteActivo = !flotanteActivo;
      if (!flotanteActivo) { flotanteMinimizado = false; flotantePorAltura = false; }
      aplicarFlotante(true);
    });
    // El modo «en vez del panel» estaba documentado y persistido pero no tenía control: solo se
    // podía activar escribiendo la clave a mano. El botón lo conmuta y en móvil vuelve a
    // «adicional», que es el único modo con sentido cuando no hay panel lateral que ocultar.
    const enVez = el("previa-flotante-en-vez");
    if (enVez) enVez.addEventListener("click", () => {
      flotanteActivo = true;
      flotanteMinimizado = false;
      flotantePorAltura = false;
      flotanteModo = flotanteModo === "en-vez" || esMovilPrevia() ? "adicional" : "en-vez";
      aplicarFlotante(true);
    });
    const cerrar = el("previa-flotante-cerrar");
    if (cerrar) cerrar.addEventListener("click", () => {
      flotanteActivo = false;
      flotanteMinimizado = false;
      flotantePorAltura = false;
      aplicarFlotante(true);
    });
    const minimizar = el("previa-flotante-minimizar");
    if (minimizar) minimizar.addEventListener("click", () => {
      flotanteMinimizado = !flotanteMinimizado;
      flotantePorAltura = false;
      aplicarFlotante(false);
    });
    const restaurar = el("previa-flotante-restaurar");
    if (restaurar) restaurar.addEventListener("click", () => {
      flotanteMinimizado = false;
      flotantePorAltura = false;
      aplicarFlotante(false);
    });
    const canvas = el("previa-flotante-canvas");
    if (canvas) {
      canvas.addEventListener("pointerdown", (e) => {
        // En modo mirar el canvas no recibe el toque (CSS), y aquí se falsifica de nuevo:
        // solo el lápiz del panel puede entregar un clic al modelo.
        if (!flotanteActivo || flotanteMinimizado || !editando) return;
        ponerPulsos(canvas, e);
      });
      canvas.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        if (!flotanteActivo || !editando) return;
        const primero = oyentesDeModelo(modeloActual())[0];
        if (!primero) return;
        e.preventDefault();
        pulsar(primero.idRef);
      });
    }
    const asa = el("previa-flotante-asa");
    if (asa) {
      asa.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        arrastreFlotante = { tipo: "mover", puntero: e.pointerId, x: e.clientX, inicio: flotanteDesplazamiento };
        asa.classList.add("dragging");
        try { asa.setPointerCapture(e.pointerId); } catch (error) { /* sin captura */ }
        e.preventDefault();
      });
      // El asa también es un botón: con el foco, las flechas mueven la miniatura por el mismo
      // helper acotado que el puntero, sin exigir arrastrar.
      asa.addEventListener("keydown", (e) => {
        // Ctrl/Alt/Meta pertenecen a los atajos globales: no mover la miniatura ni cancelar
        // la navegación nativa. Mayús no se filtra porque no modifica esta acción.
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        flotanteDesplazamiento += e.key === "ArrowLeft" ? 8 : -8;
        reclampFlotante();
        aplicarPosicionFlotante(true);
      });
    }
    const esquina = el("previa-flotante-esquina");
    if (esquina) {
      esquina.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        arrastreFlotante = { tipo: "tamano", puntero: e.pointerId, x: e.clientX, inicio: flotanteTamano };
        esquina.classList.add("dragging");
        try { esquina.setPointerCapture(e.pointerId); } catch (error) { /* sin captura */ }
        e.preventDefault();
      });
      esquina.addEventListener("keydown", (e) => {
        // Mayús es el modificador documentado de la opacidad; Ctrl/Alt/Meta se dejan pasar.
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          const claves = Object.keys(OPACIDADES_FLOTANTES);
          const actual = claves.indexOf(flotanteOpacidad);
          const paso = e.key === "ArrowRight" ? 1 : -1;
          flotanteOpacidad = claves[(actual + paso + claves.length) % claves.length];
          guardarClave(CLAVE_FLOTANTE_OPACIDAD, flotanteOpacidad);
          aplicarFlotante(false);
          return;
        }
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        flotanteTamano = e.key === "Home" ? TAMANO_FLOTANTE_MIN
          : e.key === "End" ? TAMANO_FLOTANTE_MAX
            : Math.min(TAMANO_FLOTANTE_MAX, Math.max(TAMANO_FLOTANTE_MIN,
              flotanteTamano + (e.key === "ArrowRight" ? 8 : -8)));
        aplicarTamanoFlotante(true);
        reclampFlotante();
      });
    }
    document.addEventListener("pointermove", (e) => {
      if (!arrastreFlotante || e.pointerId !== arrastreFlotante.puntero) return;
      const dx = e.clientX - arrastreFlotante.x;
      if (arrastreFlotante.tipo === "mover") {
        flotanteDesplazamiento = arrastreFlotante.inicio - dx;
        reclampFlotante();
      } else {
        flotanteTamano = numeroFlotante(arrastreFlotante.inicio - dx, flotanteTamano,
          TAMANO_FLOTANTE_MIN, TAMANO_FLOTANTE_MAX);
        aplicarTamanoFlotante(false);
        reclampFlotante();
      }
      e.preventDefault();
    });
    const soltarFlotante = (e) => {
      if (!arrastreFlotante || e.pointerId !== arrastreFlotante.puntero) return;
      const tipo = arrastreFlotante.tipo;
      arrastreFlotante = null;
      const tirador = el(tipo === "mover" ? "previa-flotante-asa" : "previa-flotante-esquina");
      if (tirador) tirador.classList.remove("dragging");
      // Guardar solo al soltar: arrastrar no escribe en la preferencia ni en el documento.
      if (tipo === "mover") aplicarPosicionFlotante(true);
      else { guardarClave(CLAVE_FLOTANTE_TAMANO, String(flotanteTamano)); pintarVivo(); }
    };
    document.addEventListener("pointerup", soltarFlotante);
    document.addEventListener("pointercancel", soltarFlotante);
    if (typeof visualViewport !== "undefined" && visualViewport && visualViewport.addEventListener) {
      visualViewport.addEventListener("resize", () => {
        reclampFlotante();
        const bajo = visualViewport.height > 0 && visualViewport.height < 480;
        if (bajo && !flotanteMinimizado) {
          flotantePorAltura = true;
          flotanteMinimizado = true;
          aplicarFlotante(false);
        } else if (!bajo && flotantePorAltura) {
          flotantePorAltura = false;
          flotanteMinimizado = false;
          aplicarFlotante(false);
        }
      });
    }
  }

  function iniciar() {
    if (iniciado || !conDocumento()) return false;
    const marco = marcoPanel();
    const separador = el("separador-previa");
    if (!marco || !separador) return false;
    iniciado = true;
    // La pestaña oculta ya no mueve el reloj (`puedeAvanzar` mira `document.hidden`). Al volver se
    // rearma el bombeo; `programar()` respeta el temporizador pendiente, así que no se duplica el
    // pulso aunque la orden anterior siga en vuelo. `iniciado` evita registrar dos listeners.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      bombeoReloj.arrancar();
    });
    querida.ancho = anchoValido(leerClave(CLAVE_ANCHO, ANCHO_POR_DEFECTO), ANCHO_MINIMO, ANCHO_MAXIMO);
    querida.alto = numeroOpcional(leerClave(CLAVE_ALTO, ""), ALTO_MINIMO, ALTO_MINIMO * 8);
    querida.arriba = numeroOpcional(leerClave(CLAVE_ARRIBA, "0"), 0, ALTO_MINIMO * 8) || 0;
    queridaLado.ancho = anchoValido(leerClave(CLAVE_LADO, LADO_POR_DEFECTO), LADO_MINIMO, LADO_MAXIMO);
    queridaLado.alto = numeroOpcional(leerClave(CLAVE_LADO_ALTO, ""), LADO_ALTO_MINIMO, LADO_ALTO_MINIMO * 8);
    queridaLado.arriba = numeroOpcional(leerClave(CLAVE_LADO_ARRIBA, "0"), 0, LADO_ALTO_MINIMO * 8) || 0;
    visible = leerClave(CLAVE_VISIBLE, "1") !== "0";
    modo = leerClave(CLAVE_MODO, "vivo") === "render" ? "render" : "vivo";
    // En móvil la miniatura no nace tapando el editor: el defecto medido era un panel de
    // 144×256 sobre el código al entrar en Editor. La preferencia guardada podría reactivarla,
    // pero el arranque limpio (y el cierre con la X) deja la vista dividida despejada.
    flotanteActivo = leerDeLista(CLAVE_FLOTANTE, VALORES_FLOTANTE, "inactivo") === "activo";
    flotanteModo = leerDeLista(CLAVE_FLOTANTE_MODO, VALORES_MODO_FLOTANTE, "adicional");
    flotanteOpacidad = leerDeLista(CLAVE_FLOTANTE_OPACIDAD, OPACIDADES_FLOTANTES,
      OPACIDAD_FLOTANTE_DEFECTO);
    flotanteTamano = numeroFlotante(leerClave(CLAVE_FLOTANTE_TAMANO, ""),
      esMovilPrevia() ? 196 : 180, TAMANO_FLOTANTE_MIN, TAMANO_FLOTANTE_MAX);
    flotanteDesplazamiento = numeroFlotante(leerClave(CLAVE_FLOTANTE_POSICION, "0"),
      0, 0, 10000);
    leerFlotantes();

    montarMarco(marco, {
      caja: () => caja,
      limites: limitesPanel,
      fijar: fijarPanel,
      aplicar: aplicarPanel,
      reiniciar: () => {
        querida.ancho = ANCHO_POR_DEFECTO;
        querida.alto = null;
        querida.arriba = 0;
      },
    });
    montarMarco(marcoLado(), {
      caja: () => cajaLado,
      limites: limitesLado,
      fijar: fijarLado,
      aplicar: aplicarLado,
      reiniciar: () => {
        queridaLado.ancho = LADO_POR_DEFECTO;
        queridaLado.alto = null;
        queridaLado.arriba = 0;
      },
    });
    // la capa del panel comparte tiradores con los marcos: los suyos son nuevos y viven dentro de
    // `#previa-inspector`; los de Pantalla ya están montados arriba y no se duplican
    montarTiradoresFlotantes("panel");

    // el movimiento se sigue en el documento: el puntero puede salirse del tirador sin soltar
    document.addEventListener("pointermove", (e) => {
      if (!arrastre) return;
      aplicarArrastre(e.clientX - arrastre.x, e.clientY - arrastre.y);
      e.preventDefault();
    });
    document.addEventListener("pointerup", soltar);
    document.addEventListener("pointercancel", soltar);

    conectarModos();
    conectarSecciones();
    conectarTerminales();
    // Chips Todo/INFO/WARN/ERROR: ocultan filas ya pintadas, sin repintar ni tocar el buffer.
    for (const boton of document.querySelectorAll(".previa-log-cab [data-nivel-filtro]")) {
      boton.addEventListener("click", () =>
        aplicarFiltroNivel(boton.dataset.nivelFiltro, grupoDeFiltro(boton)));
    }
    for (const grupo of GRUPOS_FILTRO) {
      const escrito = leerClave(claveFiltro(grupo), null);
      // Solo el registro del panel hereda la clave antigua: es la consola que filtraba antes.
      const respaldo = grupo === "panel/registro" ? leerClave(CLAVE_NIVEL_FILTRO, "TODO") : "TODO";
      aplicarFiltroNivel(escrito === null ? respaldo : escrito, grupo);
    }
    conectarEntrada();
    conectarCanvas("previa-lateral-canvas");
    conectarCanvas("vista-previa");
    conectarMiniatura();
    montarCampoTexto();
    conectarEditable();
    conectarControles();
    // orden inicial de la banda: la miniatura nace encima de las dos capas del registro
    enfocarFlotante("miniatura");
    montarMenuDeOpciones();
    montarPermisos();
    montarControlIntercambio();
    montarControlMetodoExacto();
    montarToasts();
    // el desplegable del menú se cierra al tocar fuera o con Escape, como cualquier popup; no toca
    // OPFS ni el documento: es estado de la interfaz
    document.addEventListener("pointerdown", (e) => {
      // el pointerdown que abrió el campo es este mismo evento subiendo desde el canvas: no puede
      // cerrarlo. Cualquier otro toque fuera del campo le quita el foco, sin tocar el documento.
      if (e === ignorarCierreTexto) { ignorarCierreTexto = null; return; }
      if (campoTexto && e.target !== campoTexto) cerrarCampoTexto();
      if (!menuDesplegado) return;
      const dentro = SUPERFICIES.some((s) => {
        const lista = el(s.menu.lista), boton = el(s.menu.control);
        return (lista && lista.contains(e.target)) || (boton && boton.contains(e.target));
      });
      if (!dentro) cerrarMenu();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !menuDesplegado) return;
      e.preventDefault();
      cerrarMenu();
      const boton = SUPERFICIES.map((s) => el(s.menu.control))
        .find((b) => b && b.offsetParent !== null);
      if (boton) boton.focus();
    });
    // el campo es `fixed`: al desplazarse o redimensionarse la ventana su caja de referencia cambia
    window.addEventListener("scroll", colocarCampoTexto, true);
    window.addEventListener("resize", colocarCampoTexto);
    actualizarEnergiaBotones();
    aplicarPantalla(pantalla, false);
    aplicarInspector("panel", inspectorAbierto.panel, false);
    aplicarInspector("vista", inspectorAbierto.vista, false);
    actualizarUltima();
    // Antes de pintar: una recarga arranca con la decisión persistida, no con un conjunto vacío.
    hidratarPermisos();
    const alternar = el("previa-alternar");
    if (alternar) alternar.addEventListener("click", () => {
      // En «en vez de» el botón de la vista previa grande recupera el panel: vuelve al modo
      // adicional en vez de dejar dos opciones que se pisan sin que el usuario lo sepa.
      if (flotanteActivo && flotanteModo === "en-vez" && !esMovilPrevia()) {
        flotanteModo = "adicional";
        guardarClave(CLAVE_FLOTANTE_MODO, flotanteModo);
        aplicarVisible(true, true);
        aplicarFlotante(false);
        return;
      }
      aplicarVisible(!visible, true);
    });
    const cerrar = el("previa-cerrar");
    if (cerrar) cerrar.addEventListener("click", () => {
      aplicarVisible(false, true);
      // En móvil la flotante es una superficie independiente: cerrar el marco sin apagarla
      // dejaba la miniatura a 90 sobre el editor, con la X bajo el SVG hijo. Apagarla aquí
      // también persiste la preferencia, para que la próxima carga no la resucite.
      if (esMovilPrevia() && flotanteActivo) {
        flotanteActivo = false;
        flotanteMinimizado = false;
        flotantePorAltura = false;
        aplicarFlotante(true);
      }
    });

    if (typeof ResizeObserver === "function") {
      const observador = new ResizeObserver(() => {
        // al entrar en la vista Editor la fila pasa de 0 al ancho real, y al cambiar la ventana el
        // alto disponible también cambia: se recorta la preferencia guardada, no la de un rato
        aplicarPanel(false);
        aplicarLado(false);
        aplicarModoFlotante("panel", false);
        // El lienzo no se reescala por mover o cambiar de modo la consola: ese cambio despierta este
        // observador y el ajuste se salta mientras dura el gesto (la pausa la pone el propio gesto).
        // Con el emulador apagado manda la caja del lienzo (lo pinta `dibujarApagado`). El ajuste
        // por tamaño de ventana o por preset sigue pasando: cambia la caja o el par de dp.
        if (!apagado && !pausaCanvas) ajustarPantallas();
        if (!visible && !vistaActiva()) return;
        programarPintado();
      });
      if (fila()) observador.observe(fila());
      if (marco) observador.observe(marco);
      if (marcoLado()) observador.observe(marcoLado());
    }

    // Mostrar u ocultar #panel-inferior cambia el alto visible de #previa-render sin pasar por un
    // gesto de la consola: la caja ya medida puede quedar congelada en el alto anterior y dejar el
    // lienzo fuera del render recortado. Solo al cambiar esa visibilidad se descarta la medida y se
    // levanta la pausa del gesto para volver a medir. No escribe OPFS ni estado del documento.
    const consolaCompilacion = el("panel-inferior");
    if (consolaCompilacion && typeof MutationObserver === "function") {
      let visibilidadAnterior = !consolaCompilacion.hidden;
      new MutationObserver(() => {
        const visibilidadActual = !consolaCompilacion.hidden;
        if (visibilidadActual === visibilidadAnterior) return;
        visibilidadAnterior = visibilidadActual;
        medidasCanvasAplicadas.clear();
        turnoPausa++;
        pausaCanvas = false;
        if (!apagado) ajustarPantallas();
      }).observe(consolaCompilacion, { attributes: true, attributeFilter: ["hidden"] });
    }

    aplicarPanel(false);
    aplicarLado(false);
    aplicarVisible(visible, false);
    aplicarModo(modo, false);
    reclampFlotante();
    aplicarFlotante(false);
    pintarRender();
    pintarVivo();
    programarVivo(0);
    return true;
  }

  // Repinta lo que toque sin ejecutar nada: lo llama vistas.js al entrar en la vista Pantalla,
  // donde los canvas estaban ocultos y su caja medía cero.
  function repintar() {
    aplicarPanel(false);
    aplicarLado(false);
    ajustarPantallas();
    if (modo === "render") pintarRender();
    else { pintarVivo(); programarVivo(0); }
  }

  return {
    iniciar,
    // un gesto de módulo sobre el teléfono debe pausar el ajuste del canvas, igual que los de la
    // consola: el `ResizeObserver` no puede reescalar el dibujo mientras se arrastra (§345)
    pausarAjuste: pausarAjusteCanvas,
    aplicarModo,
    aplicarVisible,
    refrescarVivo,
    pintarVivo,
    pintarRender,
    repintar,
    // el mismo modelo escalado que pinta el canvas, para inspeccionarlo desde las pruebas CDP
    modeloParaEmulador,
    // el modelo CRUDO de `apkc preview`, sin reescalar: es lo que compara el launcher contra la
    // apertura directa. `modeloParaEmulador` cambia medidas y no sirve para esa comparación.
    modeloCrudo: () => modeloActual(),
    // la ROM de las instaladas que viaja en el arranque de `preview`. El diálogo de peticiones la
    // necesita para relanzar la respuesta de un helper con la MISMA sesión; sin ella el repintado
    // volvería a la ROM sembrada. Es solo lectura: escribir la ROM sigue siendo trabajo del panel.
    rutaRomDePrevia,
    // la APK que respalda la ejecución actual: la MISMA variable que recibe `argvDePrevia`, sin
    // volver a resolverla y sin leer la copia de la última compilación. El diálogo helper debe
    // relanzar sobre esta ruta, no sobre `build/app.apk` ni sobre otra sesión.
    apkDePrevia: () => apkActual,
    // abre una ficha del registro de instaladas; la usa el launcher desde la vista Aplicaciones
    abrirFicha,
    // la misma entrada que el evento de arrastre, para que una prueba pueda soltar una apk con un
    // objeto File falso y comprobar que su decisión se migra a la clave canónica de la ficha
    abrirApkSoltada,
    // conversión Go/WASM y apertura del módulo base de un AAB soltado en el emulador
    abrirAABSoltado,
    esArchivoAAB,
    // El mapa se produce solo tras un build con el snapshot de fuentes íntegro. La pantalla vuelve
    // a comprobar digest del APK y todas las fuentes antes de abrir una ubicación.
    registrarMapaDeFuentes: (mapa) => {
      mapaFuenteListeners = mapa && mapa.version === 1 ? mapa : null;
      if (typeof document !== "undefined") pintarOyentes(modeloActual());
      return !!mapaFuenteListeners;
    },
    // un clic desde fuera (la prueba de chromium): la misma orden que el puntero del canvas
    pulsar,
    // avanzar el reloj a mano sobre la sesión viva, sin tocar el guion de clics
    avanzar: avanzarManualmente,
    // teclear desde fuera (pruebas y consola): el mismo paso `--escribir` que el campo real
    escribir: enviarEscritura,
    // idioma de la app desde fuera (pruebas CDP): la misma validación que el selector
    cambiarLocale,
    cambiarCaracteristicas,
    // lectura para las pruebas: el campo real y el EditText con el foco en este momento
    campoTexto: () => ({
      montado: !!campoTexto,
      visible: !!(campoTexto && !campoTexto.hidden),
      valor: campoTexto ? campoTexto.value : "",
      idRef: focoTexto ? focoTexto.idRef : "",
      textos: Object.fromEntries(textosEscritos),
    }),
    // el modo editar, para las pruebas de chromium y la consola de desarrollo
    editar: aplicarEditable,
    anadir,
    // soltar un tipo de la paleta en un punto del layout (coordenadas del modelo)
    anadirEn,
    borrarSeleccion,
    seleccionar,
    // el historial propio del diseñador (los mismos caminos que Ctrl+Z/Ctrl+Mayús+Z)
    deshacerDiseno,
    rehacerDiseno,
    // el modo cómodo: el dex del build entra en el guion vivo con la firma que manda la pestaña
    intercambiarDelBuild,
    puedeIntercambiarRecursos,
    intercambiarRecursosDelBuild,
    // lectura para las pruebas: el modelo dibujado en el modo Vista previa (no el código)
    modeloVivo: () => modeloVivo,
    // el intérprete solo intercambia sobre una sesión viva; la pestaña lo usa para decidir si
    // inicia el emulador o aplica el dex directamente
    tieneSesion: () => !!resumenEjecucion(modeloActual()),
    // el id con el que el panel habla a la sesión viva del worker; cambia con cada build/apk
    idSesion: () => idSesion,
    // identidad canónica de los permisos y conjunto hidratado, para que una prueba CDP sepa qué
    // clave sembrar sin adivinarla ni depender de la ruta compartida de soltado
    identidadPermisos: () => idPermisosApk,
    // Igual que la anterior, pero espera a la medición del build en curso. El diálogo de peticiones
    // la usa para no ligarse al hash del artefacto anterior cuando el evento llega antes del SHA.
    identidadPermisosCuandoLista: () => identidadPreviaPendiente
      ? Promise.resolve(identidadPreviaPendiente).then(() => idPermisosApk)
      : Promise.resolve(idPermisosApk),
    permisosConcedidos: () => [...permisosConcedidos],
    // El permiso helper solo vive en esta ejecución de Studio; el diálogo lo añade tras relanzar
    // el preview y la próxima sesión PTY recibe la misma concesión sin escribirla a disco.
    aceptarPermisosHelper: (permisos) => {
      if (!Array.isArray(permisos)) return false;
      for (const permiso of permisos) {
        if (typeof permiso === "string" && permiso) permisosHelperSesion.add(permiso);
      }
      return true;
    },
    // falsación del contador: cerrar la sesión obliga a crear otra instancia en la próxima orden
    forzarNuevaInstancia: () => (typeof hospedador.forzarNuevaInstancia === "function"
      ? hospedador.forzarNuevaInstancia() : Promise.resolve(false)),
    // lo que el modelo publicó en `ejecucion.intercambios`, no lo que el panel pidió
    intercambios: () => (resumenEjecucion(modeloActual()) || { intercambios: [] }).intercambios,
    estado: () => ({
      ancho: caja.ancho, alto: caja.alto, arriba: caja.arriba,
      lado: cajaLado.ancho, ladoAlto: cajaLado.alto,
      visible, modo, ruta: rutaViva, pulsos: [...pulsos], editando,
      sesion: idSesion, locale, caracteristicas: [...caracteristicas], instanciasWasm, instanciasSesion,
      // el paso de escritura lleva su idRef para que la prueba distinga dos EditText aunque el
      // texto sea el mismo: `escribir:0x…/texto`, el mismo formato de `--escribir` del intérprete
      guion: guion.map((p) => p.tipo === "escribir"
        ? "escribir:" + String(p.idRef) + "/" + String(p.valor == null ? "" : p.valor)
        : p.tipo + (p.valor ? ":" + p.valor : p.firma ? ":" + p.firma : "")),
      // las rutas de OPFS que usan los pasos de hot swap, para que una prueba pueda comprobar que
      // el dex quedó bajo /previa-soltada/ y no en el proyecto
      intercambios: guion.filter((p) => p.tipo === "intercambiar").map((p) => p.ruta),
      menuAbierto: menuDesplegado,
      seccionPanel: seccion.panel, seccionVista: seccion.vista,
      // estado acoplable de las dos capas, para las pruebas de navegador sin leer estilos
      flotantes: {
        panel: { modo: inspector.modo, borde: inspector.borde,
          ancho: inspector.ancho, alto: inspector.alto },
        vista: { modo: lado.modo, borde: lado.borde,
          ancho: cajaLado.ancho, alto: cajaLado.alto },
      },
      seleccion: seleccion ? seleccion.slice() : null,
    }),
    // Lectura para las pruebas CDP de la miniatura: preferencias resueltas y la caja con la que
    // se dibujó el contorno, que debe ser la misma que calcula `cajaDeCanvas`.
    flotante: () => {
      const canvas = el("previa-flotante-canvas");
      return {
        activo: flotanteActivo, minimizado: flotanteMinimizado, modo: flotanteModo,
        opacidad: flotanteOpacidad, tamano: flotanteTamano,
        desplazamiento: flotanteDesplazamiento, editando,
        caja: canvas && modeloVivo ? cajaDeCanvas(canvas, modeloVivo) : null,
      };
    },
  };
}
