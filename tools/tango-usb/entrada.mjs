// El consumidor recibe solo el adaptador de instalación. El selector WebUSB
// y la autenticación pertenecen a una integración posterior.
import { PackageManagerInstallSession } from "@yume-chan/android-bin";
import { adaptadorInstalacionTango } from "../../tango-adaptador.mjs";

export function crearAdaptadorTango() {
  return adaptadorInstalacionTango({ PackageManagerInstallSession });
}
