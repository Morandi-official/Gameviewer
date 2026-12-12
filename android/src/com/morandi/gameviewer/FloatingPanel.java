package com.morandi.gameviewer;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.view.Display;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.WindowMetrics;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.WindowManager.LayoutParams.*;
import static com.morandi.gameviewer.Ui.*;

/** One non-focusable overlay. Shrinking it also shrinks its touch area. */
final class FloatingPanel {
    private static final int DEFAULT_WIDTH = 236, DEFAULT_HEIGHT = 178;
    private static final int MIN_WIDTH = 190, MIN_HEIGHT = 146;
    private final Context context;
    private final WindowManager windows;
    private final WindowManager.LayoutParams params;
    private final SharedPreferences prefs;
    private final FrameLayout root, content;
    private final LinearLayout body;
    private final PanelControls controls;
    private final Rect bounds = new Rect();
    private final Rect legacyInsets = new Rect();
    private final Placement compact = new Placement(), full = new Placement();
    private int opacity;
    private boolean collapsed, attached;
    private volatile boolean expanded;
    final WebView web;

    // Save sizes in dp and position as a fraction of the available travel on each axis.
    // The manual editor starts at full size and never overwrites the small window's size.
    private static final class Placement {
        float x, y, width, height;
    }

    FloatingPanel(OverlayService service) {
        Display display = service.getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);
        context = Build.VERSION.SDK_INT >= 30
            ? service.createDisplayContext(display).createWindowContext(TYPE_APPLICATION_OVERLAY, null)
            : service;
        context.setTheme(R.style.AppTheme);
        windows = context.getSystemService(WindowManager.class);
        // Older builds positioned a much larger panel at the right edge of the screen.
        prefs = service.getSharedPreferences("floating_panel_v2", Context.MODE_PRIVATE);
        compact.x = prefs.getFloat("x", 0);
        compact.y = prefs.getFloat("y", 0);
        compact.width = prefs.getFloat("width", DEFAULT_WIDTH);
        compact.height = prefs.getFloat("height", DEFAULT_HEIGHT);
        opacity = prefs.getInt("opacity", 100);

        params = new WindowManager.LayoutParams(1, 1, TYPE_APPLICATION_OVERLAY,
            FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCH_MODAL | FLAG_LAYOUT_IN_SCREEN | FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.LEFT;
        if (Build.VERSION.SDK_INT >= 30) {
            // Position in display coordinates and apply insets exactly once ourselves.
            params.setFitInsetsTypes(0);
            params.layoutInDisplayCutoutMode = LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (Build.VERSION.SDK_INT >= 28) {
            params.layoutInDisplayCutoutMode = LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }

        root = new FrameLayout(context);
        body = new LinearLayout(context);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setBackground(panel(context, PAPER, 12));
        body.setClipToOutline(true);
        root.addView(body, MATCH_PARENT, MATCH_PARENT);

        controls = new PanelControls(context, this, opacity, new Drag(false), new Drag(true),
                v -> service.stopSelf());
        body.addView(controls.header, MATCH_PARENT, dp(context, 34));
        content = new FrameLayout(context);
        body.addView(content, new LinearLayout.LayoutParams(MATCH_PARENT, 0, 1));
        web = new WebView(context);
        web.setBackgroundColor(PAPER);
        content.addView(web, MATCH_PARENT, MATCH_PARENT);
        content.addView(controls.settings, MATCH_PARENT, MATCH_PARENT);
        int corner = dp(context, 22);
        content.addView(controls.grip, new FrameLayout.LayoutParams(corner, corner, Gravity.RIGHT | Gravity.BOTTOM));
        root.addView(controls.bubble, MATCH_PARENT, MATCH_PARENT);

        if (Build.VERSION.SDK_INT < 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Rect safe = new Rect(insets.getStableInsetLeft(), insets.getStableInsetTop(),
                    insets.getStableInsetRight(), insets.getStableInsetBottom());
                if (!safe.equals(legacyInsets)) {
                    legacyInsets.set(safe);
                    root.post(this::reflow);
                }
                return insets;
            });
        }
    }

    void show() {
        reflow();
        windows.addView(root, params);
        attached = true;
    }

    void hideForCapture(boolean hide) {
        root.setVisibility(hide ? View.INVISIBLE : View.VISIBLE);
    }

    // Actual screen pixels rather than requested layout params, including on older devices
    // where system bars can move the window. The capture worker scales these before masking.
    int[] captureBounds() {
        int[] box = new int[4];
        if (!attached || !root.isShown()) return box;
        root.getLocationOnScreen(box);
        box[2] = box[0] + root.getWidth();
        box[3] = box[1] + root.getHeight();
        return box;
    }

    void setLive(boolean live) { controls.setLive(live); }
    boolean isExpanded() { return expanded; }

    void resize(boolean fill) {
        boolean changed = expanded != fill;
        if (fill && changed) {
            // A zero dimension means follow the current screen, including after rotation.
            full.x = full.y = full.width = full.height = 0;
        }
        expanded = fill;
        controls.setExpanded(fill);
        layout();
        if (changed && attached) {
            web.evaluateJavascript("window.panelChanged && window.panelChanged(" + fill + ")", null);
        }
    }

    void collapse(boolean fold) {
        collapsed = fold;
        controls.showSettings(false);
        controls.bubble.setVisibility(fold ? View.VISIBLE : View.GONE);
        body.setVisibility(fold ? View.GONE : View.VISIBLE);
        layout();
    }

    void reflow() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowMetrics metrics = windows.getCurrentWindowMetrics();
            android.graphics.Insets safe = metrics.getWindowInsets().getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            bounds.set(metrics.getBounds());
            // Rect.inset(Insets) is not a public method on Android 11.
            bounds.left += safe.left;
            bounds.top += safe.top;
            bounds.right -= safe.right;
            bounds.bottom -= safe.bottom;
        } else {
            Point size = new Point();
            windows.getDefaultDisplay().getRealSize(size);
            bounds.set(legacyInsets.left, legacyInsets.top,
                size.x - legacyInsets.right, size.y - legacyInsets.bottom);
        }
        bounds.inset(dp(context, 5), dp(context, 5));
        layout();
    }

    private Placement placement() { return expanded && !collapsed ? full : compact; }

    private void layout() {
        if (bounds.isEmpty()) return;
        Placement p = placement();
        float density = context.getResources().getDisplayMetrics().density;
        params.width = Math.min(bounds.width(), collapsed ? dp(context, 50)
                : p.width == 0 ? bounds.width() : Math.round(p.width * density));
        params.height = Math.min(bounds.height(), collapsed ? dp(context, 50)
                : p.height == 0 ? bounds.height() : Math.round(p.height * density));
        params.x = bounds.left + Math.round(p.x * (bounds.width() - params.width));
        params.y = bounds.top + Math.round(p.y * (bounds.height() - params.height));
        params.alpha = opacity / 100f;
        if (attached) windows.updateViewLayout(root, params);
    }

    private void adjust(int left, int top, int width, int height, boolean sizing) {
        if (bounds.isEmpty()) return;
        Placement p = placement();
        if (sizing) {
            // Keep the regular editor wide enough to use its rank keyboard.
            width = Math.min(bounds.width(), Math.max(dp(context, expanded ? 300 : MIN_WIDTH), width));
            height = Math.min(bounds.height(), Math.max(dp(context, expanded ? 212 : MIN_HEIGHT), height));
            float density = context.getResources().getDisplayMetrics().density;
            p.width = width / density;
            p.height = height / density;
        }
        int dx = bounds.width() - width, dy = bounds.height() - height;
        if (dx > 0) p.x = Math.max(0f, Math.min(1f, (left - bounds.left) / (float) dx));
        if (dy > 0) p.y = Math.max(0f, Math.min(1f, (top - bounds.top) / (float) dy));
        layout();
    }

    void changeSize(int direction) {
        adjust(params.x, params.y, params.width + direction * dp(context, 24),
                params.height + direction * dp(context, 18), true);
        persist();
    }

    void setOpacity(int value) {
        opacity = Math.max(30, Math.min(100, value));
        layout();
    }

    void reset() {
        compact.x = compact.y = 0;
        compact.width = DEFAULT_WIDTH;
        compact.height = DEFAULT_HEIGHT;
        opacity = 100;
        resize(false);
        persist();
    }

    void persist() {
        prefs.edit().putFloat("x", compact.x).putFloat("y", compact.y)
                .putFloat("width", compact.width).putFloat("height", compact.height)
                .putInt("opacity", opacity).apply();
    }

    void destroy() {
        if (attached) windows.removeViewImmediate(root);
        attached = false;
        web.removeJavascriptInterface("Android");
        web.stopLoading();
        content.removeView(web);
        web.destroy();
    }

    /** A tap invokes the control, but a drag anywhere on the bar moves the panel. */
    private final class Drag implements View.OnTouchListener {
        private final int slop = ViewConfiguration.get(context).getScaledTouchSlop();
        private final boolean sizing;
        private int startX, startY, startWidth, startHeight;
        private float downX, downY;
        private boolean moved;

        Drag(boolean sizing) { this.sizing = sizing; }

        @Override public boolean onTouch(View view, MotionEvent event) {
            float dx = event.getRawX() - downX;
            float dy = event.getRawY() - downY;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = event.getRawX();
                    downY = event.getRawY();
                    startX = params.x;
                    startY = params.y;
                    startWidth = params.width;
                    startHeight = params.height;
                    moved = false;
                    view.setPressed(true);
                    break;
                case MotionEvent.ACTION_MOVE:
                case MotionEvent.ACTION_UP:
                    // A busy device can combine move events. Include the final displacement
                    // before deciding whether this was a click on a control such as close.
                    if (moved || Math.hypot(dx, dy) > slop) {
                        moved = true;
                        view.setPressed(false);
                        if (sizing) {
                            adjust(startX, startY, startWidth + Math.round(dx),
                                startHeight + Math.round(dy), true);
                        } else {
                            adjust(startX + Math.round(dx), startY + Math.round(dy),
                                startWidth, startHeight, false);
                        }
                    }
                    if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                        view.setPressed(false);
                        if (moved) persist();
                        else view.performClick();
                    }
                    break;
                case MotionEvent.ACTION_CANCEL:
                    view.setPressed(false);
                    if (moved) persist();
                    break;
            }
            return true;
        }
    }
}
