package @PACKAGE@;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.support.v4.content.FileProvider;
import android.view.View;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;

public final class MainActivity extends Activity {
    private static final String AUTHORITY = "@PACKAGE@.fixtureprovider";
    @Override protected void onCreate(Bundle state) { super.onCreate(state); setContentView(R.layout.main); }
    public void offerChooser(View ignored) {
        File source = new File(getApplicationInfo().sourceDir);
        File copy = new File(getExternalFilesDir(null), "@SHORT@.apk");
        try {
            FileInputStream input = new FileInputStream(source);
            FileOutputStream output = new FileOutputStream(copy);
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            input.close();
            output.close();
            Uri uri = FileProvider.getUriForFile(this, AUTHORITY, copy);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("application/vnd.android.package-archive");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(send, "Synthetic APK share"));
        } catch (java.io.IOException | IllegalArgumentException | android.content.ActivityNotFoundException failure) {
            android.util.Log.w("SyntheticApkShare", "APK share unavailable");
        }
    }
}
