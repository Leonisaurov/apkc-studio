package com.apkc.gatt.client;

import android.app.Activity;
import android.os.Bundle;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.widget.*;
import java.util.UUID;

public class MainActivity extends Activity {
 TextView status;
 BluetoothLeScanner scanner;
 BluetoothGatt gatt;
 BluetoothGattCharacteristic attr;
 int reads=0;
 UUID service=UUID.fromString("22b822e2-0191-4821-9e82-000000000001");
 UUID characteristic=UUID.fromString("22b822e2-0191-4821-9e82-000000000002");
 BluetoothGattCallback callback;
 ScanCallback scan;
 public void onCreate(Bundle state){
   super.onCreate(state);setContentView(R.layout.main);status=(TextView)findViewById(R.id.status);
 callback=new BluetoothGattCallback(){
   public void onConnectionStateChange(BluetoothGatt g,int code,int state){
     if(code!=0){status.setText("GATT CLIENT CONNECT ERROR "+code);return;}
     if(state!=2){status.setText("GATT CLIENT STATE ERROR "+state);return;}
     if(g.discoverServices())status.setText("GATT CLIENT DISCOVER 1");else status.setText("GATT CLIENT DISCOVER 0");
   }
   public void onServicesDiscovered(BluetoothGatt g,int code){
     if(code!=0){status.setText("GATT CLIENT SERVICES ERROR "+code);return;}
     attr=g.getService(service).getCharacteristic(characteristic);
     if(g.readCharacteristic(attr))status.setText("GATT CLIENT FIRST READ 1");else status.setText("GATT CLIENT FIRST READ 0");
   }
   public void onCharacteristicRead(BluetoothGatt g,BluetoothGattCharacteristic c,byte[] value,int code){
     if(code!=0){status.setText("GATT CLIENT READ ERROR "+code);g.close();return;}
     if(value.length!=3){status.setText("GATT CLIENT WRONG LENGTH");return;}
     reads++;
     if(reads==1){
       if((value[0]&255)!=13){status.setText("GATT CLIENT WRONG FIRST BYTE");return;}
       if((value[1]&255)!=0){status.setText("GATT CLIENT WRONG SECOND BYTE");return;}
       if((value[2]&255)!=254){status.setText("GATT CLIENT WRONG THIRD BYTE");return;}
       c.setValue(new byte[]{7,0,(byte)255});
       if(g.writeCharacteristic(c))status.setText("GATT CLIENT WRITE 1");else status.setText("GATT CLIENT WRITE 0");
     }else{
       status.setText("GATT CLIENT FINAL "+(value[0]&255)+" "+(value[1]&255)+" "+(value[2]&255));
       g.close();
     }
   }
   public void onCharacteristicWrite(BluetoothGatt g,BluetoothGattCharacteristic c,int code){
     if(code!=0){status.setText("GATT CLIENT WRITE ERROR "+code);return;}
     if(g.readCharacteristic(c))status.setText("GATT CLIENT SECOND READ 1");else status.setText("GATT CLIENT SECOND READ 0");
   }
 };
 scan=new ScanCallback(){
   public void onScanResult(int type,ScanResult result){
     scanner.stopScan(this);
     try{
       gatt=result.getDevice().connectGatt(MainActivity.this,false,callback,2);
       if(gatt==null)status.setText("GATT CLIENT CONNECT REJECTED");
     }catch(SecurityException e){status.setText("GATT CLIENT CONNECT DENIED");}
   }
   public void onScanFailed(int code){status.setText("GATT CLIENT SCAN ERROR "+code);}
 };
   try{
     BluetoothManager manager=(BluetoothManager)getSystemService("bluetooth");
     scanner=manager.getAdapter().getBluetoothLeScanner();
     if(scanner==null){status.setText("GATT CLIENT SCAN DENIED");return;}
     status.setText("GATT CLIENT SCANNING");scanner.startScan(scan);
   }catch(Exception e){status.setText("GATT CLIENT ERROR "+e.getMessage());}
 }
}
