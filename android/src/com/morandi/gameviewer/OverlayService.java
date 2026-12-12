package com.morandi.gameviewer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;

public final class OverlayService extends Service {
    private static final String CHANNEL = "overlay";
    private static final String STOP = "stop";
    private static final String END_CAPTURE = "endCapture";
    private final BroadcastReceiver screenOff = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (capture != null && capture.liveRequested()) capture.stopLive();
        }
    };
    private static final String HOME = "file:///android_asset/index.html?overlay=1";
    private static final String WEBVIEW_ERROR = "无法运行小窗，请更新 Android 系统 WebView 或 Chrome";

    // The permission activity and the service run in this process on the main thread.
    static OverlayService current;
    private final Handler main = new Handler(Looper.getMainLooper());
    private FloatingPanel panel;
    private boolean opening;
    private long launchDeadline;
    private final Runnable waitForLauncher = new Runnable() {
        @Override public void run() {
            // WebView's first initialization must run on the main thread. Give
            // the launching activity time to acknowledge focus loss and stop.
            // A window that stays visible in multi-window mode must not block
            // opening indefinitely.
            if (MainActivity.isVisible() && android.os.SystemClock.uptimeMillis() < launchDeadline) {
                main.postDelayed(this, 80);
            } else {
                main.postDelayed(openPanel, 100);
            }
        }
    };
    private final Runnable openPanel = () -> {
        opening = false;
        if (!Settings.canDrawOverlays(this)) {
            stopSelf();
            return;
        }
        try {
            panel = new FloatingPanel(this);
            capture = new ScreenCapture(this, panel);
            configureWebView(panel.web);
            panel.show();
            current = this;
            panel.web.loadUrl(HOME);
        } catch (SecurityException | WindowManager.BadTokenException e) {
            fail("请检查悬浮窗权限和后台运行限制");
        } catch (RuntimeException e) {
            fail(WEBVIEW_ERROR);
        }
    };
    ScreenCapture capture;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        IntentFilter off = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenOff, off, RECEIVER_NOT_EXPORTED);
        else registerReceiver(screenOff, off);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "悬浮窗运行状态",
                NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction()) || !Settings.canDrawOverlays(this)) {
            main.removeCallbacks(waitForLauncher);
            main.removeCallbacks(openPanel);
            opening = false;
            stopSelf();
        } else if (END_CAPTURE.equals(intent.getAction())) {
            if (capture != null) capture.stopLive();
            else if (panel == null) stopSelf();
        } else if (panel != null) {
            panel.collapse(false);
        } else if (!opening) {
            try {
                foreground(false);
                opening = true;
                launchDeadline = android.os.SystemClock.uptimeMillis() + 6000;
                main.post(waitForLauncher);
            } catch (RuntimeException e) {
                fail("请检查悬浮窗权限和后台运行限制");
            }
        }
        return START_NOT_STICKY;
    }

    void foreground(boolean projecting) {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, OverlayService.class)
                .setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
        boolean live = projecting && capture != null && capture.liveRequested();
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(Ui.GREEN)
                .setContentTitle("Gameviewer · 斗地主")
                .setContentText(live ? "实时识牌中 · 正在本机分析屏幕" : projecting ? "正在截取一帧画面" : "悬浮窗已开启，点按返回设置")
                .setContentIntent(open)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_SERVICE);
        if (live) {
            PendingIntent end = PendingIntent.getService(this, 2, new Intent(this, OverlayService.class)
                    .setAction(END_CAPTURE), PendingIntent.FLAG_IMMUTABLE);
            builder.addAction(new Notification.Action.Builder(
                    Icon.createWithResource(this, R.drawable.ic_notification), "停止识牌", end).build());
        }
        Notification n = builder.addAction(new Notification.Action.Builder(
                        Icon.createWithResource(this, R.drawable.ic_notification), "关闭悬浮窗", stop).build())
                .build();
        if (Build.VERSION.SDK_INT >= 29) {
            int type = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0;
            if (projecting) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
            startForeground(1, n, type);
        } else {
            startForeground(1, n);
        }
    }

    private void configureWebView(WebView web) {
        // android_asset stays available with filesystem access disabled. Never allow other
        // documents to navigate into a WebView with a native JavaScript interface.
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri url = r.getUrl();
                String path = url.getPath();
                if ("file".equals(url.getScheme()) && path != null && path.startsWith("/android_asset/")
                        && !path.contains("..") && (!r.isForMainFrame() || HOME.equals(url.toString()))) {
                    return null;
                }
                if (!r.isForMainFrame() && url.toString().startsWith("data:image/")) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onPageFinished(WebView v, String url) {
                if (current != OverlayService.this) return;
                v.evaluateJavascript("Boolean(window.gameviewerReady && window.liveFrame && window.DDZ && window.DDZ.suggest)",
                    result -> {
                        if (!"true".equals(result) && current == OverlayService.this) fail(WEBVIEW_ERROR);
                    });
            }

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                fail("小窗已停止，请重新开启或更新系统 WebView");
                return true;
            }
        });
        web.addJavascriptInterface(new PanelActions(), "Android");
    }

    public final class PanelActions {
        private void run(Runnable action) {
            main.post(() -> {
                if (current == OverlayService.this) action.run();
            });
        }
        @JavascriptInterface public void close() { run(() -> stopSelf()); }
        @JavascriptInterface public void minimize() { run(() -> panel.collapse(true)); }
        @JavascriptInterface public void resize(boolean expanded) { run(() -> panel.resize(expanded)); }
        @JavascriptInterface public boolean isExpanded() { return panel.isExpanded(); }
        @JavascriptInterface public void startLive() { run(() -> capture.startLive()); }
        @JavascriptInterface public void stopLive() { run(() -> capture.stopLive()); }
        @JavascriptInterface public void capture() { run(() -> capture.request()); }
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (panel != null) panel.reflow();
    }

    private void fail(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        stopSelf();
    }

    @Override public void onDestroy() {
        main.removeCallbacks(waitForLauncher);
        main.removeCallbacks(openPanel);
        unregisterReceiver(screenOff);
        current = null;
        if (capture != null) capture.destroy();
        if (panel != null) panel.destroy();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
