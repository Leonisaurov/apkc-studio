package com.apkc.radio.scanner;
import android.app.Activity;
import android.os.Bundle;
import android.bluetooth.*;
import android.content.*;
import android.widget.*;
import android.view.View;
public class MainActivity extends Activity {
 TextView status;
 BluetoothAdapter adapter;
 int started=0; int found=0; int finished=0; int clicks=0;
 String peer="";
 BroadcastReceiver receiver;
 boolean activeAfterStart;
 public void onCreate(Bundle state) {
   super.onCreate(state);setContentView(R.layout.main);status=(TextView)findViewById(R.id.status);
   adapter=BluetoothAdapter.getDefaultAdapter();
   receiver=new BroadcastReceiver(){public void onReceive(Context context,Intent intent) {
     String action=intent.getAction();
     if(BluetoothAdapter.ACTION_DISCOVERY_STARTED.equals(action)){started++;}
     if(BluetoothDevice.ACTION_FOUND.equals(action)){
       BluetoothDevice device=(BluetoothDevice)intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
       if(device!=null){found++;peer=device.getName();}
     }
     if(BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(action)){finished++;show();}
   }};
   IntentFilter filter=new IntentFilter(BluetoothDevice.ACTION_FOUND);
   filter.addAction(BluetoothAdapter.ACTION_DISCOVERY_STARTED);
   filter.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
   registerReceiver(receiver,filter,Context.RECEIVER_EXPORTED);
   boolean accepted=adapter.startDiscovery();activeAfterStart=adapter.isDiscovering();
   if(!accepted){status.setText("SCAN DENIED "+bit(activeAfterStart));}
   Button b=(Button)findViewById(R.id.action);
   b.setOnClickListener(new View.OnClickListener(){public void onClick(View v){
     clicks++;
     if(clicks==1){adapter.startDiscovery();adapter.cancelDiscovery();}
     else {unregisterReceiver(receiver);adapter.startDiscovery();show();}
   }});
 }
 int bit(boolean b){if(b){return 1;}return 0;}
 void show(){status.setText("SCAN "+started+" "+found+" "+finished+" "+peer+" ACTIVE "+bit(adapter.isDiscovering())+" WAS "+bit(activeAfterStart));}
}
