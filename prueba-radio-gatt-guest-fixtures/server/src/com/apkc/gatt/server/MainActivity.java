package com.apkc.gatt.server;

import android.app.Activity;
import android.os.Bundle;
import android.os.ParcelUuid;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.widget.*;
import java.util.UUID;

public class MainActivity extends Activity {
 TextView status;
 BluetoothGattServer server;
 BluetoothLeAdvertiser advertiser;
 UUID service=UUID.fromString("22b822e2-0191-4821-9e82-000000000001");
 UUID characteristic=UUID.fromString("22b822e2-0191-4821-9e82-000000000002");
 byte[] stored=new byte[]{13,0,(byte)254};
 AdvertiseCallback advertisement;
 BluetoothGattServerCallback callback;
 public void onCreate(Bundle state){
   super.onCreate(state);setContentView(R.layout.main);status=(TextView)findViewById(R.id.status);
 advertisement=new AdvertiseCallback(){
   public void onStartSuccess(AdvertiseSettings s){status.setText("GATT SERVER ADVERTISING");}
   public void onStartFailure(int code){status.setText("GATT SERVER ADVERTISE ERROR "+code);}
 };
 callback=new BluetoothGattServerCallback(){
   public void onServiceAdded(int code,BluetoothGattService s){
     if(code!=0){status.setText("GATT SERVER SERVICE ERROR "+code);return;}
     AdvertiseSettings settings=new AdvertiseSettings.Builder().setConnectable(true).build();
     AdvertiseData data=new AdvertiseData.Builder().addServiceUuid(new ParcelUuid(service)).build();
     advertiser.startAdvertising(settings,data,advertisement);
   }
   public void onCharacteristicReadRequest(BluetoothDevice d,int request,int offset,BluetoothGattCharacteristic c){
     boolean ok=server.sendResponse(d,request,0,offset,stored);
     if(ok)status.setText("GATT SERVER READ 1");else status.setText("GATT SERVER READ 0");
   }
   public void onCharacteristicWriteRequest(BluetoothDevice d,int request,BluetoothGattCharacteristic c,boolean prepared,boolean response,int offset,byte[] value){
     if(prepared){status.setText("GATT SERVER WRONG PREPARED");return;}
     if(!response){status.setText("GATT SERVER WRONG RESPONSE");return;}
     if(offset!=0){status.setText("GATT SERVER WRONG OFFSET");return;}
     if(value.length!=3){status.setText("GATT SERVER WRONG LENGTH");return;}
     boolean ok=server.sendResponse(d,request,0,offset,null);
     if(ok)stored=value;
     if(!ok){status.setText("GATT SERVER WRITE 0");return;}
     status.setText("GATT SERVER WRITE 1 "+(value[0]&255)+" "+(value[1]&255)+" "+(value[2]&255));
   }
 };
   try{
     BluetoothManager manager=(BluetoothManager)getSystemService("bluetooth");
     advertiser=manager.getAdapter().getBluetoothLeAdvertiser();
     if(advertiser==null){status.setText("GATT SERVER ADVERTISE DENIED");return;}
     server=manager.openGattServer(this,callback);
     BluetoothGattService s=new BluetoothGattService(service,0);
     s.addCharacteristic(new BluetoothGattCharacteristic(characteristic,10,17));
     if(server.addService(s))status.setText("GATT SERVER QUEUED 1");else status.setText("GATT SERVER QUEUED 0");
   }catch(Exception e){status.setText("GATT SERVER ERROR "+e.getMessage());}
 }
}
