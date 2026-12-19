// Ajustes del proyecto: se leen y se guardan en el propio AndroidManifest.xml. Se monta con
// las piezas del orquestador para no importarlo desde aquí.

// F2: los ajustes se aplican sobre lo que hay en el editor. Si el manifiesto está abierto, su
// buffer manda —también el de una pestaña sucia inactiva, que conserva `texto`—: leer OPFS y
// reescribir el fichero tiraría los cambios sin guardar. Una pestaña limpia inactiva tiene
// `texto = null` y se relee de disco, igual que hace el editor al activarla.
export function bufferDelManifiesto(doc, activa, textoEditor) {
  if (!doc) return null;
  const buffer = activa ? textoEditor : doc.texto;
  return typeof buffer === "string" ? buffer : null;
}

export function crearAjustes({ hospedador, rutaManifiesto, conBloqueo, claveRevision,
  revisionActual, nuevaRevision, documentoDe, DOCUMENTOS, EDITOR, renderPestanas, refrescarArbol,
  publicar, nota, ajustesDelManifiesto, conAjustes, guardarEnStore = null }) {
  // El manifiesto que manda es el del editor si está abierto; si no, la copia de OPFS.
  async function textoDelManifiesto() {
    const doc = documentoDe(rutaManifiesto);
    const activo = DOCUMENTOS.activa === rutaManifiesto;
    const enBuffer = bufferDelManifiesto(doc, activo, activo ? EDITOR.texto() : null);
    return { doc, texto: enBuffer !== null ? enBuffer : await hospedador.texto(rutaManifiesto) };
  }

  async function leerAjustes(silencioso) {
    const aviso = document.getElementById("estado-ajustes");
    const { texto } = await textoDelManifiesto();
    if (!texto) {
      if (aviso) aviso.textContent = "no hay AndroidManifest.xml todavía";
      return null;
    }
    const a = ajustesDelManifiesto(texto);
    const poner = (id, valor) => {
      const campo = document.getElementById(id);
      if (campo && valor !== undefined && valor !== "") campo.value = valor;
    };
    poner("ajustes-minsdk", a.minSdk || "21");
    poner("ajustes-targetsdk", a.targetSdk || "34");
    poner("ajustes-versioncode", a.versionCode || "1");
    poner("ajustes-versionname", a.versionName || "0.1");
    if (aviso && !silencioso) {
      aviso.textContent = "leído del manifiesto: minSdk " + (a.minSdk || "?") +
        " · targetSdk " + (a.targetSdk || "?") + " · " + (a.versionName || "?") +
        " (" + (a.versionCode || "?") + ")";
    }
    return a;
  }

  async function guardarAjustes() {
    const valor = (id) => {
      const campo = document.getElementById(id);
      return campo ? campo.value : "";
    };
    const aviso = document.getElementById("estado-ajustes");
    try {
      const { doc, texto } = await textoDelManifiesto();
      if (!texto) { nota("no hay AndroidManifest.xml que ajustar"); return; }
      const nuevo = conAjustes(texto, {
        minSdk: valor("ajustes-minsdk"),
        targetSdk: valor("ajustes-targetsdk"),
        versionCode: valor("ajustes-versioncode"),
        versionName: valor("ajustes-versionname"),
      });
      // Si el manifiesto lo gestiona el DocumentStore, el guardado pasa por su camino
      // verificado (y bloquea/expone conflicto); si no, sigue la vía legacy de siempre.
      if (doc && typeof guardarEnStore === "function") {
        const resultado = await guardarEnStore(rutaManifiesto, nuevo, doc);
        if (resultado && resultado.manejado === true) {
          if (!resultado.ok) {
            const motivo = "no se guardó el manifiesto: " + (resultado.motivo || "conflicto");
            if (aviso) aviso.textContent = motivo;
            nota(motivo);
            return;
          }
          await refrescarArbol();
          const target = Number(valor("ajustes-targetsdk"));
          const politica = target < 34
            ? " · targetSdk " + target + " está por detrás de la política actual de Google Play"
            : "";
          if (aviso) aviso.textContent = "guardado en AndroidManifest.xml" + politica;
          nota("ajustes guardados en el manifiesto" + politica);
          return;
        }
      }
      // Igual que `guardar()`: la revisión se lee y se confirma dentro del mismo bloqueo que la
      // escritura. Si se mirara antes, otra ventana podía guardar entre la confirmación y el
      // `escribir` y su cambio se perdía sin avisar (TOCTOU).
      const confirmar = (texto) => typeof window === "undefined" ||
        typeof window.confirm !== "function" ? true : window.confirm(texto);
      let revision = null;
      let sobrescribir = true;
      await conBloqueo(async () => {
        const revisionGuardada = revisionActual(rutaManifiesto);
        if (doc && doc.revision && revisionGuardada && doc.revision !== revisionGuardada &&
            !confirmar("Otra ventana guardó " + rutaManifiesto + ". ¿Sobrescribirlo?")) {
          sobrescribir = false;
          return;
        }
        if (!sobrescribir) return;
        const r = await hospedador.escribir(rutaManifiesto, new TextEncoder().encode(nuevo));
        if (r && r.tipo === "error") throw new Error(r.error);
        revision = nuevaRevision();
        try { localStorage.setItem(claveRevision(rutaManifiesto), revision); } catch (e) { /* sin revisión */ }
      });
      if (!sobrescribir) {
        if (aviso) aviso.textContent = "guardado cancelado: otra ventana cambió el manifiesto";
        return;
      }
      if (doc) {
        doc.revision = revision;
        doc.texto = nuevo;
        doc.base = nuevo;
        doc.sucio = false;
        if (DOCUMENTOS.activa === rutaManifiesto) EDITOR.poner(nuevo);
        renderPestanas();
      }
      await refrescarArbol();
      // `mutacion/guardar` no lo atendía `recibirRemoto`: el manifiesto cambiaba en OPFS pero
      // las otras ventanas seguían con su buffer viejo. `guardado` sí recarga con la revisión.
      publicar({ tipo: "guardado", ruta: rutaManifiesto, revision });
      const target = Number(valor("ajustes-targetsdk"));
      const politica = target < 34
        ? " · targetSdk " + target + " está por detrás de la política actual de Google Play"
        : "";
      if (aviso) aviso.textContent = "guardado en AndroidManifest.xml" + politica;
      nota("ajustes guardados en el manifiesto" + politica);
    } catch (e) {
      if (aviso) aviso.textContent = "no se pudo guardar: " + (e && e.message ? e.message : e);
    }
  }
  return { leerAjustes, guardarAjustes };
}
