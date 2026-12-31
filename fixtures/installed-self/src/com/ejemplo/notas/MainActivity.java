package com.ejemplo.notas;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.widget.ArrayAdapter;
import android.widget.ImageView;
import android.widget.ListView;
import android.widget.TextView;

public class MainActivity extends Activity {
    public void onCreate(Bundle estado) {
        super.onCreate(estado);
        setContentView(R.layout.principal);
        TextView titulo = (TextView) findViewById(R.id.titulo);
        ImageView icono = (ImageView) findViewById(R.id.app_icon);
        ListView lista = (ListView) findViewById(R.id.lista);
        titulo.setText("Cargando paquetes...");
        lista.setAdapter(new ArrayAdapter(this, R.layout.item, new String[] { "Cargando paquetes..." }));
        new Handler().post(new Cargador(this, titulo, icono, lista));
    }
}
