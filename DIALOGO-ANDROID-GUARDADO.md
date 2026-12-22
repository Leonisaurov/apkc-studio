# A6.1: interacción modal en superficie guardada
La superficie común acepta los controles pintados de un diálogo, cancelación exterior
solo con `cancelarFuera` publicado por el intérprete y nunca atraviesa a Activity.
La fuente de identidad es el diálogo superior del modelo crudo; el Worker exige concesión,
revisión, paquete, actividad y ruta declarada única (o token de cancelación exacto).
El RPC genérico de pulsación/escritura no atraviesa una capa modal. El editor de texto
modal no se habilita en esta entrega: se conserva la representación y se consume el toque.

Prueba real de navegador: `prueba-biblioteca-dialogo-android.cjs <sitio empaquetado> <fixture.apk>`.
Usa la APK sintética sin firma producida por `laboratorio/pages/saved-dialog-fixture.go.txt`
del repositorio Emulator, copiada a un checkout materializado de APKC Web como
`apkc/pages_dialog_fixture_test.go`. Producirla con `APKC_ANDROID_JAR` apuntando a un
SDK local y `DIALOG_FIXTURE` a una ruta de salida, mediante
`go test -run '^TestEmitSavedDialogFixture$' -count=1`. No utiliza código de una APK ajena.
Ejecutar el mismo test con `APKC_PRUEBA_TACTIL=1`; las dos variantes cierran la red
fuera del origen y permanecen offline al importar la APK. Verifica Cancelar, Aceptar,
dismiss exterior, rechazo de reenvío obsoleto, identidad ajena, lease ajena, pulsación
genérica durante un modal y ausencia de click-through; el resultado aparece en el canvas
de la propia ejecución invitada.
