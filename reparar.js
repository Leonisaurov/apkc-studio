// Último recurso del usuario: descarta solo el service worker y las cachés del alcance del editor.
// No se ofrece en la barra principal: vive dentro de Tema → Reparar caché, tras un confirm.
const boton = document.getElementById("reparar-cache");
if (boton) {
  boton.addEventListener("click", async () => {
    if (!confirm("Se borrará la copia guardada de apkc studio y se recargará la página. ¿Continuar?")) return;
    boton.disabled = true;
    try {
      const alcance = new URL("./", location.href);
      const prefijo = "apkc-studio-" + encodeURIComponent(alcance.pathname) + "-";
      const registro = await navigator.serviceWorker.getRegistration(alcance.href);
      if (registro?.scope === alcance.href) await registro.unregister();
      const claves = await caches.keys();
      await Promise.all(claves.filter((c) => c.startsWith(prefijo)).map((c) => caches.delete(c)));
      location.reload();
    } catch (e) {
      boton.disabled = false;
      boton.textContent = "No se pudo reparar: " + (e && e.message ? e.message : e);
    }
  });
}
