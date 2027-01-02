package com.apkc.lan.server;
import android.app.Activity;
import android.os.Bundle;
import android.widget.*;
import android.view.View;
import java.io.*;
import java.net.*;
public class MainActivity extends Activity {
 TextView status; ServerSocket listener;
 public void onCreate(Bundle state) {
  super.onCreate(state);setContentView(R.layout.main);status=(TextView)findViewById(R.id.status);
  try { listener=new ServerSocket(4100);status.setText("LISTEN 4100"); }
  catch(Exception e) { status.setText("BIND ERROR "+e.getMessage()); }
  Button action=(Button)findViewById(R.id.action);
  action.setOnClickListener(new View.OnClickListener(){ public void onClick(View v){
   try { Socket peer=listener.accept();InputStream in=peer.getInputStream();byte[] data=new byte[3];int n=in.read(data);OutputStream out=peer.getOutputStream();if((data[0]&255)==99){status.setText("RX "+n+" "+(data[0]&255)+" "+(data[1]&255)+" "+(data[2]&255)+" HOLD OPEN");}else if((data[0]&255)==31){int eof=in.read();status.setText("RX "+n+" "+(data[0]&255)+" "+(data[1]&255)+" "+(data[2]&255)+" EOF "+eof);peer.close();}else{out.write(new byte[]{21,22,23});status.setText("RX "+n+" "+(data[0]&255)+" "+(data[1]&255)+" "+(data[2]&255)+" TX 3 21 22 23");peer.close();} }
   catch(Exception e) { status.setText("ACCEPT ERROR "+e.getMessage()); }
  }});
 }
}
