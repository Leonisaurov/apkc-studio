package com.apkc.radio.client;
import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Message;
import android.bluetooth.*;
import android.widget.*;
import android.view.View;
import java.io.*;
import java.util.*;
public class MainActivity extends Activity {
 TextView status;
 BluetoothSocket socket;
 int count;
 int sum;
 String ordered="";
 Handler handler=new Handler(){
  public void handleMessage(Message m){
   if(m.what==1){
    count=count+1;sum=sum+m.arg1;
    if(count<=64){ordered=ordered+" "+m.arg1;}
    status.setText("RX "+count+" "+sum+ordered);
   }else{
    status.setText("CLOSED "+count+" "+sum+ordered);
   }
  }
 };
 class Reader extends Thread {
  InputStream input;
  Reader(InputStream input){this.input=input;}
  public void run(){
   try{
    while(true){
     int value=input.read();
     if(value<0){handler.obtainMessage(2,0,0).sendToTarget();return;}
     handler.obtainMessage(1,value,0).sendToTarget();
    }
   }catch(IOException e){handler.obtainMessage(2,0,0).sendToTarget();}
  }
 }
 public void onCreate(Bundle state){
  super.onCreate(state);setContentView(R.layout.main);status=(TextView)findViewById(R.id.status);
  Button start=(Button)findViewById(R.id.connect);
  start.setOnClickListener(new View.OnClickListener(){public void onClick(View v){
   try{
    BluetoothAdapter a=BluetoothAdapter.getDefaultAdapter();Set<BluetoothDevice> peers=a.getBondedDevices();
    Iterator<BluetoothDevice> it=peers.iterator();BluetoothDevice peer=it.next();
    socket=peer.createRfcommSocketToServiceRecord(UUID.fromString("00001101-0000-1000-8000-00805f9b34fb"));
    socket.connect();status.setText("CONNECTED");new Reader(socket.getInputStream()).start();
   }catch(Exception e){status.setText("ERROR "+e.getMessage());}
  }});
  Button info=(Button)findViewById(R.id.info);info.setOnClickListener(new View.OnClickListener(){public void onClick(View v){send(new byte[]{16,4,1});}});
  Button data=(Button)findViewById(R.id.send);data.setOnClickListener(new View.OnClickListener(){public void onClick(View v){send(new byte[]{0,127,(byte)255});}});
 }
 void send(byte[] bytes){
  try{socket.getOutputStream().write(bytes);status.setText("SENT "+bytes.length);}catch(Exception e){status.setText("ERROR "+e.getMessage());}
 }
}
