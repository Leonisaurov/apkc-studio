// Host experimental de journal con presencia cooperativa. No importado por
// pantallas. La atestación de alcance no se deriva de Web Locks: por defecto
// no hay forma de afirmar que las ventanas antiguas estén cubiertas.
import {crearGuardaPresenciaRenombre} from "./presencia-editor-renombre.mjs";
import {crearAdaptadorRespaldoRenombre} from "./journal-renombre-opfs.mjs";

export function crearAdaptadorRenombreConPresencia(proyecto,{
  locks=globalThis.navigator?.locks,certificarAlcance,...opciones
}={}){
  const guarda=crearGuardaPresenciaRenombre(proyecto,{locks,certificarAlcance});
  const base=crearAdaptadorRespaldoRenombre(proyecto,{
    ...opciones,locks,estadoDocumentos:guarda.estadoDocumentos,
  });
  return Object.freeze({...base,
    // Orden único: presencia exclusiva, después candado ordinario UUID.
    // Los editores adquieren presencia compartida antes de abrir su store.
    conCandadoProyecto(p,usar){
      return guarda.conExclusiva(p,()=>base.conCandadoProyecto(p,usar));
    },
  });
}
