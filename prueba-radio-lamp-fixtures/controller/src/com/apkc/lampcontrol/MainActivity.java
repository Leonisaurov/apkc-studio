package com.apkc.lampcontrol;

import android.app.Activity;
import android.os.Bundle;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.widget.*;
import android.view.View;
import java.util.UUID;

public class MainActivity extends Activity {
  private static final UUID SERVICE = UUID.fromString("22b822e2-0191-4821-9e82-000000000101");
  private static final UUID CHARACTERISTIC = UUID.fromString("22b822e2-0191-4821-9e82-000000000102");
  private TextView status;
  private BluetoothLeScanner scanner;
  private BluetoothGatt gatt;
  private BluetoothGattCharacteristic characteristic;
  private boolean verifyBlue50;

  private String describe(byte[] value) {
    if (value == null || value.length != 3) return "respuesta inválida";
    String powerText = "apagada";
    String colorText = "blanca";
    if (value[0] == 1) powerText = "encendida";
    if (value[1] == 1) colorText = "azul";
    return powerText + " · " + colorText + " · " + (value[2] & 255) + "%";
  }

  private void connect() {
    if (gatt != null) { status.setText("Conectado con la lámpara"); return; }
    if (scanner == null) {
      BluetoothManager manager = (BluetoothManager) getSystemService("bluetooth");
      scanner = manager.getAdapter().getBluetoothLeScanner();
    }
    if (scanner == null) { status.setText("Bluetooth LE no está disponible"); return; }
    status.setText("Buscando lámpara");
    try { scanner.startScan(scan); }
    catch (SecurityException e) { status.setText("Permiso de búsqueda denegado"); }
  }

  private void sendBlue50() {
    if (gatt == null || characteristic == null) { status.setText("Sin conexión: no se envió el cambio"); return; }
    verifyBlue50 = true;
    status.setText("Esperando confirmación de escritura…");
    if (!characteristic.setValue(new byte[] {1, 1, 50}) || !gatt.writeCharacteristic(characteristic)) {
      verifyBlue50 = false;
      status.setText("La escritura no se pudo iniciar");
    }
  }

  private void readState() {
    if (gatt == null || characteristic == null) { status.setText("Sin conexión: no se leyó el estado"); return; }
    verifyBlue50 = false;
    status.setText("Leyendo estado real…");
    if (!gatt.readCharacteristic(characteristic)) status.setText("La lectura no se pudo iniciar");
  }

  private final BluetoothGattCallback callback = new BluetoothGattCallback() {
    public void onConnectionStateChange(BluetoothGatt source, int code, int state) {
      if (code != 0) { status.setText("Error de conexión GATT " + code); return; }
      if (state == 2) {
        status.setText("Conectando servicios GATT…");
        if (!source.discoverServices()) status.setText("No se pudieron descubrir los servicios");
      } else if (state == 0) {
        if (gatt == source) gatt = null;
        characteristic = null;
        verifyBlue50 = false;
        source.close();
        status.setText("Desconectado");
      }
    }
    public void onServicesDiscovered(BluetoothGatt source, int code) {
      if (code != 0) { status.setText("Error al descubrir servicios " + code); return; }
      BluetoothGattService service = source.getService(SERVICE);
      characteristic = null;
      if (service != null) characteristic = service.getCharacteristic(CHARACTERISTIC);
      if (characteristic == null) { status.setText("La lámpara no ofrece el servicio esperado"); return; }
      status.setText("Conectado con la lámpara");
    }
    public void onCharacteristicWrite(BluetoothGatt source, BluetoothGattCharacteristic value, int code) {
      if (code != 0) { verifyBlue50 = false; status.setText("Error de escritura GATT " + code); return; }
      if (!verifyBlue50) return;
      status.setText("Escritura recibida; leyendo de nuevo…");
      if (!source.readCharacteristic(value)) { verifyBlue50 = false; status.setText("No se pudo verificar la lectura"); }
    }
    public void onCharacteristicRead(BluetoothGatt source, BluetoothGattCharacteristic value, byte[] bytes, int code) {
      if (code != 0) { verifyBlue50 = false; status.setText("Error de lectura GATT " + code); return; }
      if (bytes == null || bytes.length != 3) { verifyBlue50 = false; status.setText("Respuesta de lámpara inválida"); return; }
      if (verifyBlue50) {
        verifyBlue50 = false;
        if (bytes[0] == 1 && bytes[1] == 1 && bytes[2] == 50) {
          status.setText("Confirmado: Azul · 50% · encendida");
        } else {
          status.setText("No confirmado: lectura " + describe(bytes));
        }
      } else {
        status.setText("Leído: " + describe(bytes));
      }
    }
  };

  private final ScanCallback scan = new ScanCallback() {
    public void onScanResult(int type, ScanResult result) {
      scanner.stopScan(this);
      try {
        gatt = result.getDevice().connectGatt(MainActivity.this, false, callback, 2);
        if (gatt == null) status.setText("La conexión no se pudo iniciar");
      } catch (SecurityException e) {
        status.setText("Permiso de conexión denegado");
      }
    }
    public void onScanFailed(int code) { status.setText("Error de búsqueda GATT " + code); }
  };

  public void onCreate(Bundle saved) {
    super.onCreate(saved);
    setContentView(R.layout.main);
    status = (TextView) findViewById(R.id.status);
    Button connectButton = (Button) findViewById(R.id.connect);
    connectButton.setOnClickListener(new View.OnClickListener() {
      public void onClick(View view) { connect(); }
    });
    Button blueButton = (Button) findViewById(R.id.blue50);
    blueButton.setOnClickListener(new View.OnClickListener() {
      public void onClick(View view) { sendBlue50(); }
    });
    Button readButton = (Button) findViewById(R.id.read);
    readButton.setOnClickListener(new View.OnClickListener() {
      public void onClick(View view) { readState(); }
    });
    Button disconnectButton = (Button) findViewById(R.id.disconnect);
    disconnectButton.setOnClickListener(new View.OnClickListener() {
      public void onClick(View view) {
        if (gatt == null) { status.setText("Desconectado"); return; }
        status.setText("Desconectando…");
        gatt.disconnect();
      }
    });
  }
}
