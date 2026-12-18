# Empaquetado local de Tango para APKC Studio
En este directorio, con Node 24 y npm:
```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```
La instalación de dependencias requiere npm; el módulo generado no descarga nada al importarse. Conserva juntos `dist/tango-usb.mjs` y `dist/TANGO-LICENSES.txt`. No se publica desde esta rama. esbuild se usa solo para empaquetar y su binario opcional se instala con npm, sin ejecutar scripts de paquetes.

Se fijan Tango ADB 2.6.4, WebUSB 2.3.2 y Android Bin 2.1.0, más las dependencias transitivas e integridades. Referencia: [Tango v2.6.4](https://github.com/yume-chan/ya-webadb/releases/tag/v2.6.4), commit `cdc74fa6b14313ae38c3136f32cf5b0a153a20f0`. El bundle solo expone la sesión de instalación mediante el adaptador acotado. No exporta shell, no consulta dispositivos ni persiste claves. El paquete de WebUSB está fijado pero no se incluye aún en la salida: el selector, la autenticación y el consentimiento de sesión se integran por separado. Las pruebas usan un transporte inerte, no un teléfono.
