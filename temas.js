// Temas de interfaz y de terminal. Se aplican en <html> con data-tema/data-tema-consola y las
// variables de style.css hacen el resto; no hay dependencias ni hojas externas.
(() => {
  const CLAVE_UI = "apkc-studio/tema";
  const CLAVE_TERM = "apkc-studio/tema-consola";
  const CLAVE_BOTONES = "apkc-studio/botones-iconos";
  const CLAVE_FUENTE = "apkc-studio/fuente-editor";
  const FUENTES = { "12": 1, "13": 1, "14": 1, "16": 1 };

  const UI = {
    apkc: "Oscuro",
    catppuccin: "Catppuccin Mocha",
    "rose-pine": "Rosé Pine",
    "tokyo-night": "Tokyo Night",
    gruvbox: "Gruvbox",
    taller: "Taller artesanal",
    terminal: "Terminal moderno",
    "azul-refinado": "Azul refinado",
    claro: "Claro",
    sistema: "Sistema",
  };
  const TERM = {
    catppuccin: "Catppuccin Mocha",
    "rose-pine": "Rosé Pine",
    gruvbox: "Gruvbox",
    "solarized-dark": "Solarized Dark",
    dracula: "Dracula",
  };

  function leer(clave, permitidos, porDefecto) {
    try {
      const valor = localStorage.getItem(clave);
      // `permitidos[valor]` aceptaba claves heredadas (`constructor`, `__proto__`, `toString`):
      // una preferencia corrupta dejaba `data-tema` sin bloque CSS o una fuente inválida.
      return valor && Object.hasOwn(permitidos, valor) ? valor : porDefecto;
    } catch (e) {
      return porDefecto;
    }
  }

  function aplicarFuente(px) {
    document.documentElement.style.setProperty("--ed-fuente", px + "px/1.5 var(--mono)");
  }

  const esquemaSistema = window.matchMedia?.("(prefers-color-scheme: light)");
  let preferenciaUI = leer(CLAVE_UI, UI, "apkc");

  function aplicarUI(preferencia) {
    document.documentElement.dataset.tema = preferencia === "sistema"
      ? (esquemaSistema?.matches ? "claro" : "apkc") : preferencia;
  }

  const cambioSistema = () => {
    if (preferenciaUI === "sistema") aplicarUI(preferenciaUI);
  };
  if (esquemaSistema?.addEventListener) esquemaSistema.addEventListener("change", cambioSistema);
  else esquemaSistema?.addListener?.(cambioSistema);

  function aplicar() {
    const term = leer(CLAVE_TERM, TERM, "catppuccin");
    aplicarUI(preferenciaUI);
    document.documentElement.dataset.temaConsola = term;
    let iconos = false;
    try { iconos = localStorage.getItem(CLAVE_BOTONES) === "1"; } catch (e) { /* sin preferencia */ }
    if (iconos) document.documentElement.dataset.botones = "iconos";
    else delete document.documentElement.dataset.botones;
    aplicarFuente(leer(CLAVE_FUENTE, FUENTES, "13"));
  }

  aplicar();

  document.addEventListener("DOMContentLoaded", () => {
    const selUI = document.getElementById("tema-ui");
    const selTerm = document.getElementById("tema-consola");
    if (!selUI || !selTerm) return;
    for (const [id, nombre] of Object.entries(UI)) selUI.add(new Option(nombre, id));
    for (const [id, nombre] of Object.entries(TERM)) selTerm.add(new Option(nombre, id));
    selUI.value = preferenciaUI;
    selTerm.value = document.documentElement.dataset.temaConsola;

    selUI.addEventListener("change", () => {
      preferenciaUI = selUI.value;
      aplicarUI(preferenciaUI);
      try { localStorage.setItem(CLAVE_UI, preferenciaUI); } catch (e) { /* sin persistencia */ }
    });
    selTerm.addEventListener("change", () => {
      document.documentElement.dataset.temaConsola = selTerm.value;
      try { localStorage.setItem(CLAVE_TERM, selTerm.value); } catch (e) { /* sin persistencia */ }
    });

    const fuente = document.getElementById("fuente-editor");
    if (fuente) {
      const guardada = leer(CLAVE_FUENTE, FUENTES, "13");
      fuente.value = guardada;
      aplicarFuente(guardada);
      fuente.addEventListener("change", () => {
        aplicarFuente(fuente.value);
        try { localStorage.setItem(CLAVE_FUENTE, fuente.value); } catch (e) { /* sin persistencia */ }
      });
    }

    const iconos = document.getElementById("botones-iconos");
    if (iconos) {
      iconos.checked = document.documentElement.dataset.botones === "iconos";
      iconos.addEventListener("change", () => {
        if (iconos.checked) document.documentElement.dataset.botones = "iconos";
        else delete document.documentElement.dataset.botones;
        try { localStorage.setItem(CLAVE_BOTONES, iconos.checked ? "1" : "0"); } catch (e) { /* sin persistencia */ }
      });
    }

    // Mantener abierto al ajustar preferencias permite recorrer las opciones con el teclado.
    const menu = document.getElementById("menu-apariencia");
    if (menu) {
      const resumen = menu.querySelector(":scope > summary");
      const inicioMovil = document.getElementById("apariencia-inicio-movil");
      if (inicioMovil) {
        const ancla = document.createComment("Apariencia en la barra de estado");
        menu.before(ancla);
        const estrecha = window.matchMedia("(max-width: 760px)");
        function ubicarMenu() {
          if ((menu.parentNode === inicioMovil) === estrecha.matches) return;
          const foco = menu.contains(document.activeElement) ? document.activeElement : null;
          if (estrecha.matches) inicioMovil.append(menu);
          else ancla.after(menu);
          // Recolocar el mismo nodo conserva valores/eventos, pero puede perder el foco.
          // Nunca se lo quitamos a otro control ni enfocamos una vista oculta.
          if (foco?.getClientRects().length) foco.focus({ preventScroll: true });
        }
        estrecha.addEventListener("change", ubicarMenu);
        ubicarMenu();
      }
      document.addEventListener("pointerdown", (e) => {
        if (menu.open && !menu.contains(e.target)) menu.open = false;
      });
      menu.addEventListener("keydown", (e) => {
        if (!menu.open || e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        // Solo maneja las teclas de este menú; otros diálogos conservan su Escape.
        e.preventDefault();
        e.stopPropagation();
        menu.open = false;
        resumen?.focus();
      });
    }
  });
})();
