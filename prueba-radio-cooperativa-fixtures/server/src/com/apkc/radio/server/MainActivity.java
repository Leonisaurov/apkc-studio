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
 BluetoothSocket socket;
 int phase;
 public void onCreate(Bundle state) {
   super.onCreate(state);setContentView(R.layout.main);status=(TextView)findViewById(R.id.status);
   try {
     BluetoothManager manager=(BluetoothManager)getSystemService("bluetooth"); BluetoothAdapter a=manager.getAdapter();
     server=a.listenUsingRfcommWithServiceRecord("synthetic serial proof",UUID.fromString("00001101-0000-1000-8000-00805f9b34fb"));
     Set<BluetoothDevice> bonded=a.getBondedDevices(); status.setText("PEER LISTEN "+bonded.size());
   }catch(Exception e){status.setText("PEER ERROR "+e.getMessage());}
   Button button=(Button)findViewById(R.id.action);
   button.setOnClickListener(new View.OnClickListener(){public void onClick(View v){try{
     if(phase==0){
       socket=server.accept();
       phase=1;
       status.setText("PEER CONNECTED");
     }else if(phase==1){
       readPacket();
     }else if(phase==2){
       sendPacket(new byte[]{65,0,(byte)255});
     }else if(phase==3){
       readPacket();
     }else if(phase==4){
       sendPacket(new byte[]{(byte)128,66});
     }else if(phase==5){
       sendPacket(new byte[]{67,0,(byte)254});
   }else if(phase==6){
       socket.getOutputStream().write(new byte[]{17,0,(byte)238});
       socket.close();
       server.close();
       status.setText("PEER CLOSED");
     phase=7;
   }else{
     BluetoothManager manager=(BluetoothManager)getSystemService("bluetooth");
     BluetoothAdapter adapter=manager.getAdapter();
     server=adapter.listenUsingRfcommWithServiceRecord("synthetic serial proof",UUID.fromString("00001101-0000-1000-8000-00805f9b34fb"));
     phase=0;
     status.setText("PEER LISTEN "+adapter.getBondedDevices().size());
     }
   }catch(Exception e){status.setText("PEER ERROR "+e.getMessage());}}});
 }
 void readPacket() throws IOException {
   byte[] bytes=new byte[1024];
   int n=-1;
   try { n=socket.getInputStream().read(bytes); }
   catch(IOException closed) { relistenAfterClose(); return; }
   if(n<0) { relistenAfterClose(); return; }
   String result="PEER RX "+n;
   for(int i=0;i<n;i++){result=result+" "+(bytes[i]&255);}
   status.setText(result);
   phase=phase+1;
 }
 void relistenAfterClose() throws IOException {
   try { socket.close(); } catch(IOException ignored) {}
   try { server.close(); } catch(IOException ignored) {}
   BluetoothManager manager=(BluetoothManager)getSystemService("bluetooth");
   BluetoothAdapter adapter=manager.getAdapter();
   server=adapter.listenUsingRfcommWithServiceRecord("synthetic serial proof",UUID.fromString("00001101-0000-1000-8000-00805f9b34fb"));
   phase=0;
   status.setText("PEER LISTEN "+adapter.getBondedDevices().size());
 }
 void sendPacket(byte[] reply) throws IOException {
   try { socket.getOutputStream().write(reply); }
   catch(IOException closed) { relistenAfterClose(); return; }
   status.setText("PEER TX "+phase);
   phase=phase+1;
 }
}
