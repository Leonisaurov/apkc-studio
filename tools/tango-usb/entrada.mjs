import { Adb, AdbDaemonTransport } from "@yume-chan/adb";
import { AdbDaemonWebUsbDeviceManager } from "@yume-chan/adb-daemon-webusb";
import { PackageManager, PackageManagerInstallSession } from "@yume-chan/android-bin";
import { adaptadorInstalacionTango } from "../../tango-adaptador.mjs";
import { crearControlInstalacionUsb } from "./control.mjs";
import { crearFronteraUsb } from "./sesion.mjs";

function crearAdaptadorTango() {
  return adaptadorInstalacionTango({ PackageManagerInstallSession });
}

// Creating the facade and importing this module do not access WebUSB.
// The only browser permission request originates in seleccionar(click).
export function crearTangoUsb({ verificar } = {}) {
  const conexion = crearFronteraUsb({
    entorno: () => ({
      seguro: globalThis.isSecureContext === true,
      usb: globalThis.isSecureContext === true ? globalThis.navigator && Reflect.get(globalThis.navigator, "usb") : undefined,
      activacion: globalThis.navigator?.userActivation?.isActive === true,
    }),
    crearGestor: usb => new AdbDaemonWebUsbDeviceManager(usb),
    autenticar: opciones => AdbDaemonTransport.authenticate(opciones),
    cerrarConexion: dispositivo => dispositivo.raw.close(),
    crearPackageManager: transporte => new PackageManager(new Adb(transporte)),
    adaptador: crearAdaptadorTango(),
  });
  return crearControlInstalacionUsb({conexion, verificar,
    activacion(evento) {
      if (globalThis.navigator?.userActivation?.isActive !== true || !(evento instanceof Event)) return false;
      // Verify DOM event identity rather than accepting an object with a Boolean flag.
      try { return Object.getOwnPropertyDescriptor(Event.prototype, "type").get.call(evento) === "click"; }
      catch { return false; }
    },
  });
}
