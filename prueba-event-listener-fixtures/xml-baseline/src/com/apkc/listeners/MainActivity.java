package com.apkc.listeners;
import android.app.Activity;
import android.os.Bundle;
import android.view.View;
import android.widget.*;
import android.text.*;
public class MainActivity extends Activity {
 TextView status;
 Button target;
 EditText input;
 int first=0; int second=0; int xml=0; int watchA=0; int watchB=0;
 TextWatcher watcherA;
 TextWatcher watcherB;
 public void onCreate(Bundle b) {
  super.onCreate(b); setContentView(R.layout.main);
  status=(TextView)findViewById(R.id.status);
  target=(Button)findViewById(R.id.target);
  input=(EditText)findViewById(R.id.input);
  target.setOnClickListener(new View.OnClickListener(){public void onClick(View v){first=first+1; update();}});
  target.setOnClickListener(new View.OnClickListener(){public void onClick(View v){second=second+1; update();}});
  watcherA=new TextWatcher(){public void beforeTextChanged(CharSequence s,int st,int c,int a){} public void onTextChanged(CharSequence s,int st,int before,int c){watchA=watchA+1;update();} public void afterTextChanged(Editable e){}};
  watcherB=new TextWatcher(){public void beforeTextChanged(CharSequence s,int st,int c,int a){} public void onTextChanged(CharSequence s,int st,int before,int c){watchB=watchB+1;update();} public void afterTextChanged(Editable e){}};
  input.addTextChangedListener(watcherA); input.addTextChangedListener(watcherB);
  findViewById(R.id.remove).setOnClickListener(new View.OnClickListener(){public void onClick(View v){target.setOnClickListener(null);input.removeTextChangedListener(watcherA);update();}});
  update();
 }
 public void xmlClick(View v){xml=xml+1;update();} public void xmlAlt(View v){xml=xml+10;update();}
 void update(){ status.setText("FIRST "+first+" SECOND "+second+" XML "+xml+" WATCHA "+watchA+" WATCHB "+watchB); }
}
