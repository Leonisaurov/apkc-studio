package com.ejemplo.notas;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.TextView;
import java.util.List;

final class Cargador implements Runnable {
    private final MainActivity actividad;
    private final TextView titulo;
    private final ListView lista;

    Cargador(MainActivity app, TextView label, ListView rows) {
        actividad = app;
        titulo = label;
        lista = rows;
    }

    public void run() {
        PackageManager gestor = actividad.getPackageManager();
        List<PackageInfo> paquetes = gestor.getInstalledPackages(0);
        String[] filas = new String[paquetes.size()];
        String salida = "COUNT=" + paquetes.size();
        for (int i = 0; i < paquetes.size(); i++) {
            PackageInfo info = paquetes.get(i);
            filas[i] = info.applicationInfo.packageName + ":" +
                gestor.getApplicationLabel(info.applicationInfo);
            salida = salida + "|" + filas[i];
        }
        titulo.setText(salida);
        lista.setAdapter(new ArrayAdapter(actividad, R.layout.item, filas));
    }
}
