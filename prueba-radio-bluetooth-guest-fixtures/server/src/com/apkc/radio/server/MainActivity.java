package com.apkc.radio.server;
import android.app.Activity;
import android.os.Bundle;
import android.bluetooth.*;
import android.widget.*;
import android.view.View;
import java.io.*;
import java.util.*;
public class MainActivity extends Activity {
 TextView status;
 BluetoothServerSocket server;
 public void onCreate(Bundle state) {
   super.onCreate(state);setContentView(R.layout.main);status=(TextView)findViewById(R.id.status);
   try { BluetoothManager mgr=(BluetoothManager)getSystemService("bluetooth");BluetoothAdapter a=mgr.getAdapter();server=a.listenUsingRfcommWithServiceRecord("fixture",UUID.fromString("00001101-0000-1000-8000-00805f9b34fb"));status.setText("SERVER LISTEN "+a.getBondedDevices().size()); }catch(Exception e){ status.setText("SERVER ERROR "+e.getMessage());}
   Button b=(Button)findViewById(R.id.action);
   b.setOnClickListener(new View.OnClickListener(){public void onClick(View v){try{
     BluetoothSocket s=server.accept(); InputStream in=s.getInputStream();byte[] data=new byte[3];int n=in.read(data);OutputStream out=s.getOutputStream();out.write(new byte[]{13,0,(byte)254});s.close();server.close();
     status.setText("SERVER RX "+n+" "+(data[0]&255)+" "+(data[1]&255)+" "+(data[2]&255));
   }catch(Exception e){status.setText("SERVER ERROR "+e.getMessage());}}});
 }
}