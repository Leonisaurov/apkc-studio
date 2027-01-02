package com.apkc.listeners;
import android.app.Activity;
import android.os.Bundle;
import android.view.View;
import android.widget.*;
public class MainActivity extends Activity {
 TextView status;
 Button first;
 Button second;
 Button withoutId;
 int a=0; int b=0; int c=0;
 public void onCreate(Bundle saved){
  super.onCreate(saved);
  setContentView(R.layout.main);
  status=(TextView)findViewById(R.id.status);
  LinearLayout box=(LinearLayout)findViewById(R.id.container);
  first=new Button(this);
  first.setId(R.id.duplicate);
  first.setText("First");
  first.setOnClickListener(new View.OnClickListener(){public void onClick(View v){a=a+1;update();}});
  box.addView(first);
  second=new Button(this);
  second.setId(R.id.duplicate);
  second.setText("Second");
  second.setOnClickListener(new View.OnClickListener(){public void onClick(View v){b=b+1;update();}});
  box.addView(second);
  withoutId=new Button(this);
  withoutId.setText("No ID");
  withoutId.setOnClickListener(new View.OnClickListener(){public void onClick(View v){c=c+1;update();}});
  box.addView(withoutId);
  update();
 }
 void update(){status.setText("A "+a+" B "+b+" C "+c);}
}
