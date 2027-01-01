package android.support.v4.content;
import android.content.Context;
import android.net.Uri;
import java.io.File;
// Compile-time fixture only: the emulator provides this narrowly recognized bridge.
public final class FileProvider {
    public static Uri getUriForFile(Context context, String authority, File file) {
        throw new UnsupportedOperationException("The test requires APKC's emulator bridge");
    }
}
