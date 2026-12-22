# Pin de pruebas de evolución, no de despliegue

`.github/emulator-evolution-pin.txt` identifica exclusivamente la revisión
canónica de Emulator que usa la validación de `integration/studio-evolution`
y sus ramas de trabajo. No es una rama flotante ni una autorización de
publicación. El archivo debe ser un SHA completo en una línea.

`evolution-pins.py` usa ese valor en el gate de evolución; las versiones del
compilador, Node, Go y Playwright se siguen verificando contra el workflow
canónico. `actualizar-emulador-ui.py --evolution-only` sincroniza y verifica
la instantánea de los módulos compartidos y su hash sin escribir el workflow
de publicación. La comprobación normal de Pages exige el pin propio de Pages,
y falla si no coincide con la instantánea. Para publicar se necesitará
alineación explícita de la revisión y autorización de despliegue; no se
modifica ni se activa ese flujo durante la evolución.
