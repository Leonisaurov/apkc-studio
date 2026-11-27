// Trusted Types: la página solo escribe HTML escapado por sus propias funciones. La política no
// es una identidad ciega: rechaza etiquetas `script` y atributos de evento REALES antes de devolver
// el TrustedHTML. El texto que viene de la consola o del resaltador ya pasó por `textoHtml`, así
// que `<`, `>` y `"` son entidades: un `&lt;a onclick=alert(1)&gt;` es contenido inofensivo y no
// debe confundirse con marcado. Si el navegador no tiene la API, devuelve la cadena y el
// comportamiento es el de siempre (§184).
const NOMBRE = "apkc-studio";

// Solo cuenta el marcado literal. Recorremos las etiquetas que empiezan por `<` de verdad: dentro
// de una etiqueta se mira el nombre y los atributos; los valores entre comillas se descartan antes
// de buscar manejadores, porque son texto del atributo, no atributos nuevos. Así el texto escapado
// (`&lt;`, `&quot;`) nunca dispara el rechazo y los `on*` de identificadores Java tampoco.
function htmlPeligroso(texto) {
  const etiquetas = /<\s*([A-Za-z][\w:-]*)\b([^>]*)>/g;
  let m;
  while ((m = etiquetas.exec(texto))) {
    if (m[1].toLowerCase() === "script") return true;
    const atributos = m[2].replace(/"[^"]*"|'[^']*'/g, "");
    if (/\son[a-z]+\s*=/i.test(atributos)) return true;
  }
  return false;
}

let politica = null;
try {
  if (typeof trustedTypes !== "undefined" && trustedTypes.createPolicy) {
    politica = trustedTypes.createPolicy(NOMBRE, {
      createHTML(cadena) {
        const texto = String(cadena);
        if (htmlPeligroso(texto)) {
          throw new Error("la política de Trusted Types rechazó este HTML");
        }
        return texto;
      },
      createScriptURL(cadena) {
        const texto = String(cadena);
        if (!/^(hospedador\.js|\/[^/].*)$/.test(texto) && !texto.startsWith("blob:")) {
          throw new Error("la política de Trusted Types rechazó esta URL de script");
        }
        return texto;
      },
      // createURL no existe en todos los motores: enlaceConfiable comprueba su presencia.
    });
  }
} catch (e) {
  politica = null; // otra política ya tomó el nombre: seguimos sin romper la página
}

export function htmlConfiable(cadena) {
  return politica ? politica.createHTML(cadena) : String(cadena);
}

export function urlConfiable(cadena) {
  return politica ? politica.createScriptURL(cadena) : String(cadena);
}

export function enlaceConfiable(cadena) {
  return politica && typeof politica.createURL === "function"
    ? politica.createURL(cadena)
    : String(cadena); // Chromium aún no expone TrustedURL; estos href son literales o blobs de aquí
}
