import { Adb, AdbDaemonTransport } from "@yume-chan/adb";
import { AdbDaemonWebUsbDeviceManager } from "@yume-chan/adb-daemon-webusb";
import { PackageManager, PackageManagerInstallSession } from "@yume-chan/android-bin";
import { adaptadorInstalacionTango } from "../../tango-adaptador.mjs";
import { crearFronteraUsb } from "./sesion.mjs";

export function crearAdaptadorTango() {
  return adaptadorInstalacionTango({ PackageManagerInstallSession });
}

// Creating the facade and importing this module do not access WebUSB.
// The only browser permission request originates in seleccionar(click).
export function crearTangoUsb() {
  return crearFronteraUsb({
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
}
