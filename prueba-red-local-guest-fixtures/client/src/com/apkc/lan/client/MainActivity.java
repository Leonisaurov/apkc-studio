package com.apkc.lan.client;
import android.app.Activity;
import android.os.Bundle;
import android.widget.*;
import android.view.View;
import java.io.*;
import java.net.*;
public class MainActivity extends Activity {
 TextView status;
 public void onCreate(Bundle state) {
  super.onCreate(state);setContentView(R.layout.main);status=(TextView)findViewById(R.id.status);
  Button alpha=(Button)findViewById(R.id.alpha);Button beta=(Button)findViewById(R.id.beta);Button hold=(Button)findViewById(R.id.hold);Button orderly=(Button)findViewById(R.id.orderly);
  alpha.setOnClickListener(new View.OnClickListener(){ public void onClick(View v){exchange("10.213.1.2",false);} });
  beta.setOnClickListener(new View.OnClickListener(){ public void onClick(View v){exchange("10.213.2.2",false);} });
  hold.setOnClickListener(new View.OnClickListener(){ public void onClick(View v){exchange("10.213.1.2",true);} });
  orderly.setOnClickListener(new View.OnClickListener(){ public void onClick(View v){sendThenClose();} });
 }
 void exchange(String host,boolean holdRead){
  try {
   Socket peer=new Socket(host,4100);OutputStream out=peer.getOutputStream();byte[] sent=new byte[]{11,12,13};if(holdRead)sent[0]=(byte)99;out.write(sent);
   InputStream in=peer.getInputStream();byte[] data=new byte[3];int n=in.read(data);
   status.setText("TX 3 "+(sent[0]&255)+" 12 13 RX "+n+" "+(data[0]&255)+" "+(data[1]&255)+" "+(data[2]&255));peer.close();
  }catch(Exception e){status.setText("ERROR "+e.getMessage());}
 }
 void sendThenClose(){
  try { Socket peer=new Socket("10.213.1.2",4100);peer.getOutputStream().write(new byte[]{31,32,33});peer.close();status.setText("TX_CLOSE 3 31 32 33"); }
  catch(Exception e){status.setText("ERROR "+e.getMessage());}
 }
}
