package com.fastdl.bank.app;

import android.Manifest;
import android.app.ActivityManager;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebSettings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int MEDIA_PERMISSION_REQUEST_CODE = 1001;
    private static final String FDL_APP_TITLE = "FDL Banking";
    private static final int FDL_BRAND_COLOR = Color.parseColor("#BA7E44");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyFdlTaskDescription();
        requestMissingMediaPermissions();

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebSettings settings = this.bridge.getWebView().getSettings();
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);

            this.bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    if (request == null) {
                        return;
                    }
                    List<String> resources = Arrays.asList(request.getResources());
                    boolean needsAudio = resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
                    boolean needsVideo = resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);

                    boolean audioGranted = !needsAudio ||
                        ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
                    boolean videoGranted = !needsVideo ||
                        ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;

                    if (audioGranted && videoGranted) {
                        runOnUiThread(() -> request.grant(request.getResources()));
                        return;
                    }
                    super.onPermissionRequest(request);
                }
            });
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        applyFdlTaskDescription();
    }

    @SuppressWarnings("deprecation")
    private void applyFdlTaskDescription() {
        try {
            setTitle(FDL_APP_TITLE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ActivityManager.TaskDescription td = new ActivityManager.TaskDescription.Builder()
                    .setLabel(FDL_APP_TITLE)
                    .setIcon(R.mipmap.ic_launcher)
                    .setPrimaryColor(FDL_BRAND_COLOR)
                    .build();
                setTaskDescription(td);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ActivityManager.TaskDescription td = new ActivityManager.TaskDescription(
                    FDL_APP_TITLE,
                    R.mipmap.ic_launcher,
                    FDL_BRAND_COLOR
                );
                setTaskDescription(td);
            } else {
                Bitmap icon = BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
                ActivityManager.TaskDescription td = new ActivityManager.TaskDescription(
                    FDL_APP_TITLE,
                    icon,
                    FDL_BRAND_COLOR
                );
                setTaskDescription(td);
            }
        } catch (Exception ignored) {
            // Keep default manifest label/icon if device OEM restricts TaskDescription updates
        }
    }

    private void requestMissingMediaPermissions() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), MEDIA_PERMISSION_REQUEST_CODE);
        }
    }
}
