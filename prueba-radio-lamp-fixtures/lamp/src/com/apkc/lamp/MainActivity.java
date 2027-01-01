package com.apkc.lamp;

import android.app.Activity;
import android.os.Bundle;
import android.os.ParcelUuid;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.graphics.Color;
import android.widget.*;
import java.util.UUID;

public class MainActivity extends Activity {
  private static final UUID SERVICE = UUID.fromString("22b822e2-0191-4821-9e82-000000000101");
  private static final UUID CHARACTERISTIC = UUID.fromString("22b822e2-0191-4821-9e82-000000000102");
  private final byte[] state = new byte[] {1, 0, 100}; // powered, color (0 white / 1 blue), brightness
  private TextView status;
  private TextView lamp;
  private Switch power;
  private BluetoothGattServer server;
  private BluetoothLeAdvertiser advertiser;

  private String summary() {
    String powerText = "apagada";
    String colorText = "blanca";
    if (state[0] == 1) powerText = "encendida";
    if (state[1] == 1) colorText = "azul";
    return "Lámpara " + powerText + " · " + colorText + " · " + (state[2] & 255) + "%";
  }

  private void paintState() {
    boolean on = state[0] == 1;
    String glyph = "○";
    int tint = 0xff757575;
    if (on) {
      glyph = "●";
      tint = 0xffffa000;
      if (state[1] == 1) tint = 0xff1976d2;
    }
    lamp.setText(glyph);
    lamp.setTextColor(tint);
    if (power.isChecked() != on) power.setChecked(on);
    if (on) power.setText("Encendida");
    else power.setText("Apagada");
    status.setText(summary());
  }

  public void onCreate(Bundle saved) {
    super.onCreate(saved);
    setContentView(R.layout.main);
    status = (TextView) findViewById(R.id.status);
    lamp = (TextView) findViewById(R.id.lamp);
    power = (Switch) findViewById(R.id.power);
    paintState();
    power.setOnCheckedChangeListener(new CompoundButton.OnCheckedChangeListener() {
      public void onCheckedChanged(CompoundButton button, boolean checked) {
        state[0] = (byte) 0;
        if (checked) state[0] = (byte) 1;
        paintState();
      }
    });
    // The browser preview delivers the same explicit view click as other guest actions. Handle it
    // through the Android view listener, then reconcile the widget and GATT-owned state together.
    power.setOnClickListener(new View.OnClickListener() {
      public void onClick(View view) {
        if (state[0] == 1) state[0] = (byte) 0;
        else state[0] = (byte) 1;
        power.setChecked(state[0] == 1);
        paintState();
      }
    });

    AdvertiseCallback advertisement = new AdvertiseCallback() {
      public void onStartFailure(int code) { status.setText("No se pudo anunciar la lámpara (" + code + ")"); }
    };
    BluetoothGattServerCallback callback = new BluetoothGattServerCallback() {
      public void onServiceAdded(int code, BluetoothGattService service) {
        if (code != 0) { status.setText("No se pudo preparar GATT (" + code + ")"); return; }
        AdvertiseSettings settings = new AdvertiseSettings.Builder().setConnectable(true).build();
        AdvertiseData data = new AdvertiseData.Builder().addServiceUuid(new ParcelUuid(SERVICE)).build();
        advertiser.startAdvertising(settings, data, advertisement);
      }
      public void onCharacteristicReadRequest(BluetoothDevice device, int request, int offset, BluetoothGattCharacteristic characteristic) {
        boolean ok = server.sendResponse(device, request, 0, offset, state);
        if (!ok) status.setText("No se pudo responder la lectura GATT");
      }
      public void onCharacteristicWriteRequest(BluetoothDevice device, int request, BluetoothGattCharacteristic characteristic,
          boolean prepared, boolean response, int offset, byte[] value) {
        if (prepared || !response || offset != 0 || value == null || value.length != 3 ||
            (value[0] != 0 && value[0] != 1) || (value[1] != 0 && value[1] != 1) || (value[2] < 0 || (value[2] & 255) > 100)) {
          server.sendResponse(device, request, 13, offset, null);
          status.setText("Cambio GATT rechazado");
          return;
        }
        if (!server.sendResponse(device, request, 0, offset, null)) {
          status.setText("No se pudo confirmar el cambio GATT");
          return;
        }
        state[0] = value[0]; state[1] = value[1]; state[2] = value[2];
        paintState();
      }
    };
    try {
      BluetoothManager manager = (BluetoothManager) getSystemService("bluetooth");
      BluetoothAdapter adapter = manager.getAdapter();
      advertiser = adapter.getBluetoothLeAdvertiser();
      if (advertiser == null) { status.setText("Bluetooth LE no está disponible"); return; }
      server = manager.openGattServer(this, callback);
      BluetoothGattService service = new BluetoothGattService(SERVICE, 0);
      service.addCharacteristic(new BluetoothGattCharacteristic(CHARACTERISTIC, 10, 17));
      if (!server.addService(service)) status.setText("No se pudo registrar la lámpara GATT");
    } catch (Exception e) {
      status.setText("No se pudo iniciar la lámpara: " + e.getMessage());
    }
  }
}
