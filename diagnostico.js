// El panel de diagnóstico de Inicio: pega la salida de apkc y la convierte en qué pasó y qué
// hacer. Las reglas viven en app.js (puras y probadas contra salidas reales en prueba.js); aquí
// solo se pinta. El texto pegado no sale del navegador: del registro solo se guarda una huella
// corta, nunca la frase pegada, y el informe la sanea también si viene de una versión anterior.
// El diagnóstico en vivo es un módulo hermano (`diagnostico-vivo.js`); la paleta de comandos no
// cuelga de aquí, porque es de la página entera: la importa `main.js`.
import "./diagnostico-vivo.js";
import { analyze, informe, registrar, huella } from "./app.js";
import { textoIdioma } from "./idioma.js";
import { enlaceConfiable } from "./tt.js";

(() => {
  const caja = document.getElementById("detalle-diagnostico");
  if (!caja) return;
  const entrada = document.getElementById("salida-apkc");
  const boton = document.getElementById("analizar-salida");
  const limpiar = document.getElementById("limpiar-salida");
  const resultado = document.getElementById("resultado-analisis");
  const enlaceInforme = document.getElementById("descargar-informe");
  if (!entrada || !boton || !resultado) return;
  // `aplicarIdioma` solo alcanza al HTML estático; lo que pinta este módulo pide cada cadena
  // por clave, así que el cambio de idioma se nota también en los mensajes del diagnóstico.
  const t = textoIdioma;

  const nodo = (etiqueta, clase, texto) => {
    const n = document.createElement(etiqueta);
    if (clase) n.className = clase;
    if (texto !== undefined) n.textContent = texto;
    return n;
  };

  let informeUrl = null;
  function ofrecerInforme() {
    if (!enlaceInforme) return;
    if (informeUrl) URL.revokeObjectURL(informeUrl);
    informeUrl = URL.createObjectURL(new Blob([informe()], { type: "text/markdown;charset=utf-8" }));
    enlaceInforme.href = enlaceConfiable(informeUrl);
    enlaceInforme.download = "informe-apkc.md";
    enlaceInforme.hidden = false;
  }

  function pintar() {
    const texto = entrada.value || "";
    resultado.textContent = "";
    resultado.hidden = false;
    if (!texto.trim()) {
      resultado.appendChild(nodo("p", "nota", t("diag.vacio")));
      return;
    }
    const { hits, desconocidas } = analyze(texto);
    if (!hits.length && !desconocidas.length) {
      resultado.appendChild(nodo("p", "nota", t("diag.noReconozco")));
      return;
    }
    resultado.appendChild(nodo("p", "nota",
      hits.length + (hits.length === 1 ? t("diag.regla") : t("diag.reglas")) +
      (desconocidas.length ? " · " + desconocidas.length + t("diag.sinExplicar") : "")));

    // Una línea que la página no sabe explicar también es fricción: se cuenta por su huella, no
    // por su texto, para que el informe agregado diga qué mensajes faltan por diagnosticar sin
    // publicar lo que pegó la persona (§175). `informe()` sanea además los registros antiguos.
    for (const linea of desconocidas) registrar("friccion", "linea-" + huella(linea));

    for (const h of hits) {
      registrar("regla", h.id);
      const ficha = nodo("article", "hallazgo");
      const titulo = nodo("h4");
      titulo.appendChild(nodo("span", "capa capa-" + h.capa, h.capa));
      titulo.appendChild(nodo("code", null, h.id));
      ficha.appendChild(titulo);
      ficha.appendChild(nodo("p", "que", h.que));
      ficha.appendChild(nodo("p", "hacer", t("diag.queHacer") + h.hacer));
      ficha.appendChild(nodo("pre", "linea", h.linea));
      resultado.appendChild(ficha);
    }

    if (desconocidas.length) {
      const bloque = nodo("div", "desconocidas");
      bloque.appendChild(nodo("h4", null, t("diag.tituloDesconocidas")));
      const lista = nodo("ul");
      for (const linea of desconocidas) {
        const li = nodo("li");
        li.appendChild(nodo("code", null, linea));
        lista.appendChild(li);
      }
      bloque.appendChild(lista);
      bloque.appendChild(nodo("p", "nota", t("diag.notaDesconocidas")));
      resultado.appendChild(bloque);
    }
    ofrecerInforme();
  }

  boton.addEventListener("click", (e) => {
    e.preventDefault();
    try { pintar(); }
    catch (err) {
      resultado.hidden = false;
      resultado.textContent = t("diag.error") + (err && err.message ? err.message : err);
    }
  });

  if (limpiar) limpiar.addEventListener("click", () => {
    entrada.value = "";
    resultado.textContent = "";
    resultado.hidden = true;
    if (enlaceInforme) enlaceInforme.hidden = true;
  });

  // Ctrl+Enter dentro del área analiza; el atajo global de la página no se toca.
  entrada.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); boton.click(); }
  });
})();
