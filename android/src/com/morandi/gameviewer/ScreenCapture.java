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
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One explicit consent and one VirtualDisplay per session. All frames stay in memory. */
final class ScreenCapture {
    private final OverlayService service;
    private final FloatingPanel panel;
    private final Handler main = new Handler(Looper.getMainLooper());
    private long request;
    private MediaProjection projection;
    private MediaProjection.Callback stopped;
    private VirtualDisplay display;
    private ImageReader reader;
    private boolean promoted, live, waiting;
    private LiveFrames frames;
    private Runnable deadline;

    ScreenCapture(OverlayService service, FloatingPanel panel) {
        this.service = service;
        this.panel = panel;
    }

    boolean pending(long id) { return id != 0 && request == id; }
    boolean awaiting(long id) { return pending(id) && waiting; }
    boolean liveRequested() { return live && request != 0; }

    void request() { request(false); }
    void startLive() { request(true); }

    void stopLive() {
        if (liveRequested()) finish(false, "");
    }

    private void request(boolean continuous) {
        if (request != 0) return;
        request = SystemClock.elapsedRealtimeNanos();
        live = continuous;
        waiting = true;
        try {
            if (live) status("requesting", "请在系统提示中允许共享屏幕");
            // Start while the overlay is still visible. The activity hides it before consent.
            service.startActivity(new Intent(service, CaptureActivity.class)
                .putExtra(CaptureActivity.REQUEST, request)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION));
            timeout(45000, "无法显示截屏授权，请检查后台弹窗权限或手动点选");
        } catch (RuntimeException e) {
            error("无法打开截屏授权，请检查后台弹窗权限");
        }
    }

    void awaitConsent() {
        panel.hideForCapture(true);
        timeout(120000, "授权已超时，请重试");
    }

    void begin(final long id, Intent data) {
        if (!awaiting(id)) return;
        waiting = false;
        try {
            // Android 14+ requires a foreground promotion before redeeming this single-use grant.
            service.foreground(true);
            promoted = true;
            projection = service.getSystemService(MediaProjectionManager.class)
                    .getMediaProjection(Activity.RESULT_OK, data);
            stopped = new MediaProjection.Callback() {
                @Override public void onStop() {
                    if (pending(id) && projection != null) error("系统已停止截屏");
                }
            };
            projection.registerCallback(stopped, main);
            if (live) {
                panel.hideForCapture(false);
                panel.setLive(true);
            }
            timeout(30000, "未获取到画面，请重试或改用点选");
            // Wait for the translucent activity and the system dialog to leave the display.
            main.postDelayed(() -> { if (pending(id)) openDisplay(); }, 500);
        } catch (RuntimeException e) {
            error("截屏授权不可用，请重新授权或改用点选");
        }
    }

    private DisplayMetrics metrics() {
        DisplayMetrics m = new DisplayMetrics();
        service.getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(m);
        return m;
    }

    private void openDisplay() {
        try {
            DisplayMetrics m = metrics();
            attach(m);
            if (live) {
                main.removeCallbacks(deadline);
                frames = new LiveFrames(request, m);
                status("active", "实时识牌已开启");
                main.postDelayed(frames, 160);
            }
        } catch (RuntimeException | OutOfMemoryError e) {
            error("无法截取当前页面，请手动点选");
        }
    }

    private void attach(DisplayMetrics m) {
        double scale = Math.min(1d, (live ? 1600d : 1920d) / Math.max(m.widthPixels, m.heightPixels));
        int w = (int) Math.round(m.widthPixels * scale);
        int h = (int) Math.round(m.heightPixels * scale);
        reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
        if (!live) reader.setOnImageAvailableListener(this::readFrame, main);
        if (display == null) {
            display = projection.createVirtualDisplay("Gameviewer", w, h, m.densityDpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, main);
            if (display == null) throw new IllegalStateException();
        } else {
            // Rotation/resume must reuse the original display on Android 14 and higher.
            display.resize(w, h, m.densityDpi);
            display.setSurface(reader.getSurface());
        }
    }

    private void readFrame(ImageReader source) {
        if (source != reader) return;
        Bitmap frame;
        try (Image image = reader.acquireLatestImage()) {
            if (image == null) return;
            frame = new Pixels().unpack(image);
        } catch (RuntimeException | OutOfMemoryError e) {
            error("读取画面失败，请手动点选");
            return;
        }
        // A one-shot request gives up access before encoding and reviewing its only frame.
        releaseProjection();
        final long id = request;
        new Thread(() -> {
            try {
                if (blank(frame, null)) {
                    main.post(() -> { if (pending(id)) error("画面为空，当前应用可能限制截屏，请手动点选"); });
                    return;
                }
                String data = jpeg(frame, 95);
                main.post(() -> {
                    if (!pending(id)) return;
                    request = 0;
                    panel.hideForCapture(false);
                    panel.web.evaluateJavascript("window.receiveScreen('" + data + "')", null);
                });
            } catch (RuntimeException | OutOfMemoryError e) {
                main.post(() -> { if (pending(id)) error("画面编码失败，请重试"); });
            } finally {
                frame.recycle();
            }
        }, "Gameviewer-JPEG").start();
    }

    /**
     * Poll only the newest image. The next poll waits for both JPEG encoding and WebView's
     * callback, so slow devices cannot accumulate a queue of frames or Javascript calls.
     * All fields except the worker's pixel buffers are accessed on the UI thread.
     */
    private final class LiveFrames implements Runnable {
        final long id;
        final ExecutorService worker = Executors.newSingleThreadExecutor(r -> new Thread(r, "Gameviewer-live"));
        final Pixels pixels = new Pixels();
        DisplayMetrics screen;
        int[] bounds;
        long sampled, delivered, started, blackSince;
        String cached;
        boolean echo;

        LiveFrames(long id, DisplayMetrics m) {
            this.id = id;
            screen = m;
            started = SystemClock.uptimeMillis();
            bounds = panel.captureBounds();
        }

        private boolean sameSize(DisplayMetrics m) {
            return screen.widthPixels == m.widthPixels && screen.heightPixels == m.heightPixels
                    && screen.densityDpi == m.densityDpi;
        }

        private void suspend() {
            // A fresh reader on resume makes a static screen emit a frame with the new mask.
            if (reader != null) {
                display.setSurface(null);
                reader.close();
                reader = null;
            }
            cached = null;
            blackSince = 0;
        }

        @Override public void run() {
            if (!pending(id)) return;
            sampled = SystemClock.uptimeMillis();
            try {
                DisplayMetrics m = metrics();
                int[] current = panel.captureBounds();
                boolean moving = !Arrays.equals(current, bounds) || !sameSize(m);
                bounds = current;
                screen = m;
                if (moving || panel.isExpanded() || bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) {
                    suspend();
                    next();
                    return;
                }
                if (reader == null) {
                    attach(m);
                    started = sampled;
                    main.postDelayed(this, 160);
                    return;
                }
                final ImageReader source = reader;
                final double[] mask = new double[4];
                for (int i = 0; i < 4; ++i) {
                    int side = (i % 2 == 0) ? m.widthPixels : m.heightPixels;
                    mask[i] = Math.min(1d, Math.max(0d, (double) bounds[i] / side));
                }
                timeout(30000, "屏幕采集未响应，已停止实时识牌");
                worker.execute(() -> sample(source, mask));
            } catch (RuntimeException | OutOfMemoryError e) {
                error("无法读取当前屏幕，请重新开启实时识牌");
            }
        }

        private void sample(ImageReader source, double[] mask) {
            try {
                Bitmap bitmap;
                try (Image image = source.acquireLatestImage()) {
                    bitmap = image == null ? null : pixels.unpack(image);
                }
                // null = the screen did not change, empty = a new but black frame.
                String data = bitmap == null ? null : blank(bitmap, mask) ? "" : jpeg(bitmap, 90);
                main.post(() -> deliver(data, mask));
            } catch (RuntimeException | OutOfMemoryError e) {
                main.post(() -> { if (pending(id)) error("画面读取失败，已停止实时识牌"); });
            }
        }

        private void deliver(String data, double[] mask) {
            if (!pending(id)) return;
            main.removeCallbacks(deadline);
            try {
                if (panel.isExpanded() || !sameSize(metrics()) || !Arrays.equals(bounds, panel.captureBounds())) {
                    suspend();
                    next();
                    return;
                }
                long now = SystemClock.uptimeMillis();
                boolean changed = data != null && !data.equals(cached);
                if (changed) {
                    cached = data.isEmpty() ? null : data;
                    if (cached != null) blackSince = 0;
                    else if (blackSince == 0) blackSince = now;
                }
                if (cached == null) {
                    if (blackSince != 0 && now - blackSince >= 4000) {
                        error("画面为空，当前应用可能限制截屏，请手动点选");
                        return;
                    }
                    if (blackSince == 0 && now - started >= 30000) error("未获取到画面，请重新授权");
                    else next();
                    return;
                }
                // Static surfaces may produce only one frame. Repeat it once to confirm
                // recognition, then occasionally for recalibration without re-encoding.
                if (!changed && !echo && now - delivered < 2500) {
                    next();
                    return;
                }
                echo = changed;
                delivered = now;
                timeout(30000, "小窗未响应，已停止实时识牌");
                // The only interpolated values are the fixed data prefix, unwrapped Base64
                // and finite decimal coordinates. The scanner excludes the floating panel.
                panel.web.evaluateJavascript("window.liveFrame('" + cached + "'," + Arrays.toString(mask) + ")",
                    ignored -> {
                        if (!pending(id)) return;
                        main.removeCallbacks(deadline);
                        next();
                    });
            } catch (RuntimeException | OutOfMemoryError e) {
                error("小窗无法接收画面，已停止实时识牌");
            }
        }

        private void next() {
            main.postAtTime(this, sampled + 500);
        }

        void close(ImageReader source) {
            cached = null;
            // Do not invalidate an Image's native buffer during a worker copy.
            worker.execute(() -> {
                if (source != null) source.close();
                if (pixels.bitmap != null) pixels.bitmap.recycle();
            });
            worker.shutdown();
        }
    }

    private static String jpeg(Bitmap frame, int quality) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        if (!frame.compress(Bitmap.CompressFormat.JPEG, quality, bytes)) throw new IllegalStateException();
        return "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
    }

    private static boolean blank(Bitmap frame, double[] mask) {
        // Ignore the overlay as well as status and navigation bars near the edges.
        boolean sampled = false;
        for (int y = 2; y <= 18; y++) {
            for (int x = 2; x <= 18; x++) {
                if (mask != null && x >= mask[0] * 20 && x <= mask[2] * 20
                        && y >= mask[1] * 20 && y <= mask[3] * 20) continue;
                sampled = true;
                int pixel = frame.getPixel(x * frame.getWidth() / 20, y * frame.getHeight() / 20);
                if ((pixel & 0x00f8f8f8) != 0) return false;
            }
        }
        return sampled;
    }

    /** Reuse the large direct buffers between samples, even when the device pads rows. */
    private static final class Pixels {
        Bitmap bitmap;
        ByteBuffer tight;

        Bitmap unpack(Image image) {
            Image.Plane plane = image.getPlanes()[0];
            int width = image.getWidth();
            int height = image.getHeight();
            if (plane.getPixelStride() != 4) throw new IllegalArgumentException();
            ByteBuffer pixels = plane.getBuffer();
            if (plane.getRowStride() != width * 4) {
                int size = width * height * 4;
                if (tight == null || tight.capacity() != size) tight = ByteBuffer.allocateDirect(size);
                tight.clear();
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
            if (bitmap == null || bitmap.getWidth() != width || bitmap.getHeight() != height) {
                if (bitmap != null) bitmap.recycle();
                bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            }
            bitmap.copyPixelsFromBuffer(pixels);
            return bitmap;
        }
    }

    private void status(String state, String message) {
        panel.web.evaluateJavascript("window.liveStatus(" + JSONObject.quote(state) + ","
                + JSONObject.quote(message) + ")", null);
    }

    private void timeout(int milliseconds, String message) {
        if (deadline != null) main.removeCallbacks(deadline);
        final long id = request;
        deadline = () -> { if (pending(id)) error(message); };
        main.postDelayed(deadline, milliseconds);
    }

    void error(String message) { finish(true, message); }

    private void finish(boolean failed, String message) {
        if (request == 0) return;
        boolean wasLive = live;
        request = 0;
        waiting = live = false;
        releaseProjection();
        panel.hideForCapture(false);
        if (wasLive) {
            panel.setLive(false);
            status(failed ? "error" : "stopped", message);
        } else {
            panel.web.evaluateJavascript("window.screenError(" + JSONObject.quote(message) + ")", null);
        }
    }

    private void releaseProjection() {
        main.removeCallbacksAndMessages(null);
        if (display != null) { display.release(); display = null; }
        if (frames != null) { frames.close(reader); frames = null; }
        else if (reader != null) reader.close();
        reader = null;
        if (projection != null) {
            if (stopped != null) projection.unregisterCallback(stopped);
            projection.stop();
            projection = null;
            stopped = null;
        }
        if (promoted) {
            promoted = false;
            if (OverlayService.current == service) {
                try {
                    service.foreground(false);
                } catch (RuntimeException e) {
                    service.stopSelf();
                }
            }
        }
    }

    void destroy() {
        request = 0;
        waiting = live = false;
        releaseProjection();
    }
}
