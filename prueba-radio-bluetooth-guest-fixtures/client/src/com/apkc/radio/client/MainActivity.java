package com.apkc.radio.client;
import android.app.Activity;
import android.os.Bundle;
import android.bluetooth.*;
import android.widget.*;
import android.view.View;
import java.io.*;
import java.util.*;
public class MainActivity extends Activity {
 TextView status;
 BluetoothSocket socket;
 public void onCreate(Bundle state) {
   super.onCreate(state);setContentView(R.layout.main);status=(TextView)findViewById(R.id.status);
   try { BluetoothAdapter a=BluetoothAdapter.getDefaultAdapter();Set<BluetoothDevice> devices=a.getBondedDevices();
     Iterator<BluetoothDevice> it=devices.iterator();BluetoothDevice p=it.next();BluetoothDevice peer=a.getRemoteDevice(p.getAddress());socket=peer.createRfcommSocketToServiceRecord(UUID.fromString("00001101-0000-1000-8000-00805f9b34fb"));socket.connect();socket.getOutputStream().write(new byte[]{0,127,(byte)255});status.setText("CLIENT SENT "+devices.size());
   }catch(Exception e){status.setText("CLIENT ERROR "+e.getMessage());}
   Button b=(Button)findViewById(R.id.action);
   b.setOnClickListener(new View.OnClickListener(){public void onClick(View v){try{
     InputStream in=socket.getInputStream();int available=in.available();byte[] data=new byte[3];int n=in.read(data);int eof=in.read();socket.close();
     status.setText("CLIENT RX "+n+" "+(data[0]&255)+" "+(data[1]&255)+" "+(data[2]&255)+" EOF "+eof+" AVAILABLE "+available);
   }catch(Exception e){status.setText("CLIENT ERROR "+e.getMessage());}}});
 }
}