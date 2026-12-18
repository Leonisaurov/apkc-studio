// Adaptador anfitrión de Studio. El panel, validación de ofertas y lectura de
// las capacidades son código de Emulador; Studio solo conserva su ámbito.
import {montarPanelArchivoCompartido} from './panel-archivo-compartido.mjs';
import {crearOfertaCompartida, materializarArchivoCompartido, retirarArchivoCompartido} from './archivo-compartido.mjs';

export function crearPuenteArchivoStudio({hospedador, sesion, activo, documento = globalThis.document,
  montarPanel = montarPanelArchivoCompartido, crearOferta = crearOfertaCompartida,
  materializar = materializarArchivoCompartido, retirar = retirarArchivoCompartido} = {}) {
  let panel = null;
  let envoltura = null;
  let epoca = 0;
  let orden = 0;
  let desmontado = false;
  let actual = null;
  const origenes = new WeakMap();
  const respuestas = new WeakMap();
  const retiradas = new WeakMap();
  const documentoVisible = () => documento?.hidden !== true &&
    (documento?.visibilityState == null || documento.visibilityState === 'visible');
  const enVistaAndroid = (vista = documento?.body?.dataset?.vista) => !vista || vista === 'vista' || vista === 'pestana';
  const visible = () => !!documento?.body && documentoVisible() && !desmontado &&
    enVistaAndroid() && activo();
  const mismoWorker = o => !!o?.worker && o.sesion === sesion() &&
    o.worker === hospedador.identidadWorker?.();
  const mismo = o => mismoWorker(o) && o.epoca === epoca && visible();
  const clave = (oferta) => oferta.sesion + '/' + oferta.id;
  const yaRetirada = (oferta, o) => !!retiradas.get(o.worker)?.has(clave(oferta));
  function marcarRetirada(oferta, o) {
    if (!oferta || !o?.worker) return;
    const registro = retiradas.get(o.worker) || new Set();
    registro.add(clave(oferta));
    if (registro.size > 64) registro.delete(registro.values().next().value);
    retiradas.set(o.worker, registro);
  }

  function limpiaPanel() {
    if (actual) marcarRetirada(actual, origenes.get(actual));
    actual = null;
    panel?.limpiar();
  }
  function revocar(oferta, o) {
    if (!oferta || !mismoWorker(o)) return;
    marcarRetirada(oferta, o);
    return retirar(oferta, {pedir:m => hospedador.pedirArchivoCompartido(o.worker, m)});
  }
  function limpiar() {
    const oferta = actual, o = oferta && origenes.get(oferta);
    ++epoca;  // los resultados en vuelo ya no pueden abrir el panel
    limpiaPanel();
    // El navegador cancela inmediatamente su trabajo; la revocación lógica
    // en el Worker exacto cancela también una lectura anterior en vuelo.
    void Promise.resolve(revocar(oferta, o)).catch(()=>{});
  }
  const cancelarObservacion = hospedador.observarBajaWorker?.(limpiar);

  function pedirPara(o) {
    return mensaje => {
      if (!mismo(o)) return Promise.resolve({tipo:'error', error:'La sesión Android ya terminó.'});
      return hospedador.pedirArchivoCompartido(o.worker, mensaje);
    };
  }
  function obtenerPanel() {
    if (panel || !visible()) return panel;
    envoltura = documento.createElement('div');
    envoltura.id = 'studio-archivo-compartido';
    // Los botones son controles de la página, no pulsaciones de Android,
    // ni comandos del editor. No se cancela la acción predeterminada.
    for (const tipo of ['keydown', 'pointerdown']) {
      envoltura.addEventListener(tipo, e => e.stopPropagation());
    }
    documento.body.append(envoltura);
    try {
      panel = montarPanel(envoltura, {
        async materializar(oferta, {signal}) {
          const o = origenes.get(oferta);
          if (!mismo(o) || actual !== oferta) throw new Error('La oferta Android ya no está disponible.');
          const archivo = await materializar(oferta, {pedir:pedirPara(o), signal});
          if (!mismo(o) || actual !== oferta || signal?.aborted)
            throw new Error('La oferta Android ya no está disponible.');
          return archivo;
        },
        retirar(oferta) {
          const o = origenes.get(oferta);
          // El panel puede terminar antes de que llegue otro snapshot con el
          // mismo ID. No invalida intervenidas de otro arranque o intento.
          if (actual === oferta) actual = null;
          return revocar(oferta, o);
        },
      });
    } catch (e) {
      envoltura.remove();
      envoltura = null;
      throw e;
    }
    return panel;
  }

  function ofertaDelWorker(respuesta, o) {
    const sello = respuesta.selloArchivo;
    const segunWorker = respuesta.ofertaArchivo;
    if (segunWorker?.sesion !== o.sesion || segunWorker.selloArchivo !== sello) return null;
    return crearOferta(segunWorker, {sesion:o.sesion,selloArchivo:sello});
  }

  async function ejecutar(argv, env, iconos) {
    // Un preview clásico (sin sesión) y una orden del compilador nunca se
    // convierten en canales de salida, aunque fabriquen texto con el esquema.
    const i = Array.isArray(argv) ? argv.indexOf('--sesion') : -1;
    if (argv?.[0] !== 'preview' || i < 1 || argv[i+1] !== sesion() ||
        typeof hospedador.ejecutarParaArchivoCompartido !== 'function')
      return hospedador.ejecutar(argv, env, iconos);
    if (argv.some(v => /^--?(?:recrear|intercambiar|intercambiar-recursos)(?:=|$)/.test(v))) limpiar();
    const o = {sesion:sesion(), epoca, orden:++orden, worker:null};
    const {respuesta, worker} = await hospedador.ejecutarParaArchivoCompartido(argv, env, iconos);
    o.worker = worker;
    if (respuesta && typeof respuesta === 'object' && mismoWorker(o)) {
      if (mismo(o)) {
        if (respuesta.codigo === 0) respuestas.set(respuesta, o);
        else if (o.orden === orden) limpiaPanel();
      } else if (respuesta.codigo === 0) {
        // Una orden anterior a pagehide/suspensión puede entregar la
        // primera oferta mientras el panel está oculto. No reaparece luego.
        void Promise.resolve(revocar(ofertaDelWorker(respuesta, o), o)).catch(()=>{});
      }
    }
    return respuesta;
  }

  function actualizar(modelo, respuesta) {
    const o = respuestas.get(respuesta);
    if (!mismo(o) || o.orden !== orden || respuesta?.codigo !== 0) return false;
    respuestas.delete(respuesta);   // el mismo resultado solo se consume una vez
    // Una nueva instantánea válida sin oferta revoca la vista; ejecutar otra
    // tarea del compilador, fallar al analizar JSON o repintar no la toca.
    if (!modelo?.ejecucion || !modelo?.paquete) return false;
    // Studio pinta desde su descodificador del modelo, pero una línea de
    // consola nunca autentica una oferta. Exigimos el mismo contenido
    // normalizado que el Worker autorizó independientemente en su sesión.
    const narrada = crearOferta(modelo.ejecucion.archivoCompartido, {
      sesion:o.sesion,selloArchivo:respuesta.selloArchivo,
    });
    const oferta = ofertaDelWorker(respuesta, o);
    if (!oferta || !narrada || ['id','nombre','tipo','bytes','sha256'].some(k => oferta[k] !== narrada[k])) {
      limpiaPanel();
      return false;
    }
    if (yaRetirada(oferta,o) || (actual?.id === oferta.id && actual?.selloArchivo === oferta.selloArchivo))
      return false;
    const objetivo = obtenerPanel();
    if (!objetivo) return false;
    origenes.set(oferta, o);
    if (!objetivo.ofrecer(oferta)) return false;
    if (actual) marcarRetirada(actual, origenes.get(actual));
    actual = oferta;
    return true;
  }
  const alOcultar = () => { if (!documentoVisible()) limpiar(); };
  documento?.addEventListener?.('visibilitychange', alOcultar);
  const alNavegar = e => { if (!enVistaAndroid(e.detail?.vista)) limpiar(); };
  documento?.addEventListener?.('apkc:vista', alNavegar);
  const alSalir = () => limpiar();  // también cuando la pestaña queda en BFCache
  documento?.defaultView?.addEventListener?.('pagehide', alSalir);
  function desmontar() {
    if (desmontado) return;
    limpiar();
    desmontado = true;
    cancelarObservacion?.();
    documento?.removeEventListener?.('visibilitychange', alOcultar);
    documento?.removeEventListener?.('apkc:vista', alNavegar);
    documento?.defaultView?.removeEventListener?.('pagehide', alSalir);
    panel?.desmontar();
    envoltura?.remove();
    panel = null;
    envoltura = null;
  }
  return Object.freeze({ejecutar, actualizar, limpiar, desmontar});
}
