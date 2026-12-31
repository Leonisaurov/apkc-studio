package com.ejemplo.notas;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.widget.ArrayAdapter;
import android.widget.ImageView;
import android.widget.ListView;
import android.widget.TextView;
import java.util.List;

final class Cargador implements Runnable {
    private final MainActivity actividad;
    private final TextView titulo;
    private final ImageView icono;
    private final ListView lista;

    Cargador(MainActivity app, TextView label, ImageView appIcon, ListView rows) {
        actividad = app;
        titulo = label;
        icono = appIcon;
        lista = rows;
    }

    public void run() {
        PackageManager gestor = actividad.getPackageManager();
        List<PackageInfo> paquetes = gestor.getInstalledPackages(0);
        String[] filas = new String[paquetes.size()];
        String salida = "COUNT=" + paquetes.size();
        if (!paquetes.isEmpty()) {
            PackageInfo primero = (PackageInfo) paquetes.get(0);
            icono.setImageDrawable(primero.applicationInfo.loadIcon(gestor));
        }
        for (int i = 0; i < paquetes.size(); i++) {
            PackageInfo info = (PackageInfo) paquetes.get(i);
            filas[i] = info.applicationInfo.packageName + ":" +
                gestor.getApplicationLabel(info.applicationInfo);
            salida = salida + "|" + filas[i];
        }
        titulo.setText(salida);
        lista.setAdapter(new ArrayAdapter(actividad, R.layout.item, filas));
    }
}
