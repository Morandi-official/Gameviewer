package com.morandi.gameviewer;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.Display;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

/** Each user action has its own consent, projection, frame and teardown. No file is written. */
final class ScreenCapture {
    private final OverlayService service;
    private final FloatingPanel panel;
    private final Handler main = new Handler(Looper.getMainLooper());
    private long request;
    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private boolean promoted;

    ScreenCapture(OverlayService service, FloatingPanel panel) {
        this.service = service;
        this.panel = panel;
    }

    boolean pending(long id) { return id != 0 && request == id; }

    void request() {
        if (request != 0) return;
        request = SystemClock.elapsedRealtimeNanos();
        try {
            // Start while the overlay is still visible. The activity hides it before consent.
            service.startActivity(new Intent(service, CaptureActivity.class)
                .putExtra(CaptureActivity.REQUEST, request)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION));
            timeout(6000, "无法显示截屏授权，请检查后台弹窗权限或手动点选");
        } catch (RuntimeException e) {
            error("无法打开截屏授权，请检查后台弹窗权限");
        }
    }

    void awaitConsent() {
        panel.hideForCapture(true);
        timeout(120000, "授权已超时，请重试");
    }

    void begin(Intent data) {
        try {
            // Android 14+ checks both the consent token and the foreground type in this order.
            service.foreground(true);
            promoted = true;
            projection = service.getSystemService(MediaProjectionManager.class)
                    .getMediaProjection(Activity.RESULT_OK, data);
            projection.registerCallback(stopped, main);
            timeout(7000, "未获取到画面，请重试或改用点选");
            // Wait for the translucent activity and the system dialog to leave the display.
            main.postDelayed(this::openDisplay, 500);
        } catch (RuntimeException e) {
            error("截屏授权不可用，请重新授权或改用点选");
        }
    }

    private final MediaProjection.Callback stopped = new MediaProjection.Callback() {
        @Override public void onStop() {
            if (projection != null) error("系统已停止截屏");
        }
    };

    private void openDisplay() {
        try {
            DisplayMetrics metrics = new DisplayMetrics();
            service.getSystemService(DisplayManager.class)
                    .getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(metrics);
            // Bound both dimensions and the pixel budget on high-density tablets.
            double scale = Math.min(1d, 1920d / Math.max(metrics.widthPixels, metrics.heightPixels));
            int w = (int) Math.round(metrics.widthPixels * scale);
            int h = (int) Math.round(metrics.heightPixels * scale);
            reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
            reader.setOnImageAvailableListener(this::readFrame, main);
            display = projection.createVirtualDisplay("Gameviewer", w, h, metrics.densityDpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, main);
            if (display == null) error("系统未提供画面，请手动点选");
        } catch (RuntimeException e) {
            error("无法截取当前页面，请手动点选");
        }
    }

    private void readFrame(ImageReader source) {
        if (source != reader) return;
        Bitmap frame;
        try (Image image = reader.acquireLatestImage()) {
            if (image == null) return;
            frame = unpack(image);
        } catch (RuntimeException | OutOfMemoryError e) {
            error("读取画面失败，请手动点选");
            return;
        }
        // No further frames are needed while the image is encoded or reviewed.
        releaseProjection();
        final long id = request;
        new Thread(() -> {
            try {
                if (blank(frame)) {
                    main.post(() -> {
                        if (pending(id)) error("画面为空，当前应用可能限制截屏，请手动点选");
                    });
                    return;
                }
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                if (!frame.compress(Bitmap.CompressFormat.JPEG, 95, bytes)) throw new IllegalStateException();
                String jpeg = Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
                main.post(() -> {
                    if (!pending(id)) return;
                    request = 0;
                    panel.hideForCapture(false);
                    panel.web.evaluateJavascript(
                        "window.receiveScreen('data:image/jpeg;base64," + jpeg + "')", null);
                });
            } catch (RuntimeException | OutOfMemoryError e) {
                main.post(() -> { if (pending(id)) error("画面编码失败，请重试"); });
            } finally {
                frame.recycle();
            }
        }, "Gameviewer-JPEG").start();
    }

    private static boolean blank(Bitmap frame) {
        // Ignore the outer edge, where status and navigation bars can still be visible.
        for (int y = 2; y <= 18; y++) {
            for (int x = 2; x <= 18; x++) {
                int pixel = frame.getPixel(x * frame.getWidth() / 20, y * frame.getHeight() / 20);
                if ((pixel & 0x00f8f8f8) != 0) return false;
            }
        }
        return true;
    }

    private static Bitmap unpack(Image image) {
        Image.Plane plane = image.getPlanes()[0];
        int width = image.getWidth();
        int height = image.getHeight();
        if (plane.getPixelStride() != 4) throw new IllegalArgumentException();
        ByteBuffer pixels = plane.getBuffer();
        // Some hardware pads rows, but omits padding at the end of the last row.
        if (plane.getRowStride() != width * 4) {
            ByteBuffer tight = ByteBuffer.allocateDirect(width * height * 4);
            int offset = pixels.position();
            for (int y = 0; y < height; y++) {
                int pos = offset + y * plane.getRowStride();
                pixels.limit(pos + width * 4);
                pixels.position(pos);
                tight.put(pixels);
            }
            tight.rewind();
            pixels = tight;
        }
        Bitmap imageBitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        imageBitmap.copyPixelsFromBuffer(pixels);
        return imageBitmap;
    }

    private void timeout(int milliseconds, String message) {
        main.removeCallbacksAndMessages(null);
        main.postDelayed(() -> error(message), milliseconds);
    }

    void error(String message) {
        if (request == 0) return;
        request = 0;
        releaseProjection();
        panel.hideForCapture(false);
        panel.web.evaluateJavascript("window.screenError(" + JSONObject.quote(message) + ")", null);
    }

    private void releaseProjection() {
        main.removeCallbacksAndMessages(null);
        if (display != null) { display.release(); display = null; }
        if (reader != null) { reader.close(); reader = null; }
        if (projection != null) {
            projection.unregisterCallback(stopped);
            projection.stop();
            projection = null;
        }
        if (promoted) {
            promoted = false;
            if (OverlayService.current == service) {
                try {
                    service.foreground(false);
                } catch (RuntimeException e) {
                    // A vendor may revoke foreground privileges while the game is on top.
                    service.stopSelf();
                }
            }
        }
    }

    void destroy() {
        request = 0;
        releaseProjection();
    }
}
