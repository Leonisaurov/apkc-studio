package com.apkc.textfixture;
import android.app.Activity;
import android.os.Bundle;
import android.widget.*;
import android.view.View;
public class MainActivity extends Activity {
 public void onCreate(Bundle state) {
   super.onCreate(state); setContentView(R.layout.main);
   final EditText message = (EditText)findViewById(R.id.message);
   final TextView status = (TextView)findViewById(R.id.status);
   Button send = (Button)findViewById(R.id.send);
   send.setOnClickListener(new View.OnClickListener(){public void onClick(View v) {
     status.setText("SENT [" + message.getText().toString() + "]");
   }});
 }
}
