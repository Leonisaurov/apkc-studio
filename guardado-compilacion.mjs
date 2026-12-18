// Guardado previo a compilar, extraído de pestana.js como adaptador con dependencias
// inyectadas: no conoce DOM, OPFS ni workers. Conserva el orden, los vetos y los
// contadores del flujo original; el editor sigue siendo la única entrada del documento activo.
export async function guardarDocumentosParaCompilar(adaptador) {
  const {
    documentos, esActivo, estadoSucio, hayDocumentoActivo,
    guardarActivo, rutaDeManifiesto, pareceManifiesto, avisarManifiestoInvalido,
    nuevaRevision, conBloqueo, escribir, guardarRevision, publicar, nota, relativa,
    despuesDeGuardar = () => {},
  } = adaptador || {};
  const sucios = (documentos || []).filter((doc) => doc.sucio && !doc.soloLectura);
  if (!sucios.length) {
    // buffer sin pestaña: la compatibilidad con `estadoPestana.ruta` puesto a mano
    if (!(estadoSucio && !hayDocumentoActivo())) return 0;
    return (await guardarActivo()) ? 1 : -1;
  }
  let guardados = 0;
  for (const doc of sucios) {
    // Se relee en cada vuelta: la pestaña activa puede cambiar mientras `guardarActivo` espera.
    if (esActivo(doc.ruta)) {
      // el documento activo vive en el textarea y `guardar` es su entrada única
      if (!await guardarActivo()) return -1;
      guardados += 1;
      continue;
    }
    // el documento no activo conserva su texto en `doc.texto` mientras está sucio;
    // si no lo tuviera, guardarlo como vacío borraría el fichero
    if (typeof doc.texto !== "string") {
      nota("no se pudo guardar " + relativa(doc.ruta) + " antes de compilar: el editor no tiene su texto");
      return -1;
    }
    const texto = doc.texto;
    // mismo veto que `guardar`: un manifiesto que no es manifiesto falla lejos de la causa
    if (rutaDeManifiesto(doc.ruta) && !pareceManifiesto(texto)) {
      avisarManifiestoInvalido(doc.ruta);
      return -1;
    }
    const revision = nuevaRevision();
    try {
      await conBloqueo(async () => {
        const escrito = await escribir(doc.ruta, new TextEncoder().encode(texto));
        if (escrito && escrito.tipo === "error") throw new Error(escrito.error);
        try { guardarRevision(doc.ruta, revision); } catch (e) { /* sin revisión */ }
      });
    } catch (e) {
      nota("no se pudo guardar " + relativa(doc.ruta) + " antes de compilar: " +
        (e && e.message ? e.message : e));
      return -1;
    }
    doc.revision = revision;
    doc.base = texto;
    doc.sucio = false;
    doc.texto = null;
    publicar({ tipo: "guardado", ruta: doc.ruta, revision });
    guardados += 1;
  }
  despuesDeGuardar();
  return guardados;
}
