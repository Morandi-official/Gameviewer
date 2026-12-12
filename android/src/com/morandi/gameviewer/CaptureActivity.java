package com.morandi.gameviewer;

import android.app.Activity;
import android.content.Intent;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;

/** A separate translucent task so consent returns to the game, not the launcher. */
public final class CaptureActivity extends Activity {
    static final String REQUEST = "request";
    private static final int CONSENT = 1;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        ScreenCapture capture = active();
        if (capture == null) {
            finish();
            return;
        }
        if (state != null) return; // the system permission dialog already owns this result
        capture.awaitConsent();
        try {
            MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
            Intent prompt = Build.VERSION.SDK_INT >= 34
                ? manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
                : manager.createScreenCaptureIntent();
            startActivityForResult(prompt, CONSENT);
        } catch (RuntimeException e) {
            capture.error("无法请求系统截屏权限，请改用点选");
            finish();
        }
    }

    private ScreenCapture active() {
        OverlayService service = OverlayService.current;
        long request = getIntent().getLongExtra(REQUEST, 0);
        return service != null && service.capture != null && service.capture.awaiting(request) ? service.capture : null;
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != CONSENT) return;
        // Stopping a session invalidates its token even if the system dialog is still open.
        ScreenCapture capture = active();
        if (capture != null) {
            if (result == RESULT_OK && data != null) capture.begin(getIntent().getLongExtra(REQUEST, 0), data);
            else capture.error("已取消截屏，可以手动点选录牌");
        }
        finish();
        overridePendingTransition(0, 0);
    }
}
