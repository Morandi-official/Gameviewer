package com.morandi.gameviewer;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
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
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.WindowManager.LayoutParams.*;
import static com.morandi.gameviewer.Ui.*;

/** One non-focusable overlay. Shrinking it also shrinks its touch area. */
final class FloatingPanel {
    private final Context context;
    private final WindowManager windows;
    private final WindowManager.LayoutParams params;
    private final SharedPreferences position;
    private final FrameLayout root;
    private final LinearLayout body;
    private final ImageView bubble;
    private final ImageButton resize;
    private final Rect bounds = new Rect();
    private final Rect legacyInsets = new Rect();
    private float x, y;
    private boolean collapsed, attached;
    private volatile boolean expanded;
    final WebView web;

    FloatingPanel(OverlayService service) {
        Display display = service.getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);
        context = Build.VERSION.SDK_INT >= 30
            ? service.createDisplayContext(display).createWindowContext(TYPE_APPLICATION_OVERLAY, null)
            : service;
        context.setTheme(R.style.AppTheme);
        windows = context.getSystemService(WindowManager.class);
        position = service.getSharedPreferences("position", Context.MODE_PRIVATE);
        x = position.getFloat("x", 1f);
        y = position.getFloat("y", 0.14f);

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
        body.setBackground(panel(context, PAPER, 15));
        body.setClipToOutline(true);
        root.addView(body, MATCH_PARENT, MATCH_PARENT);
        LinearLayout bar = new LinearLayout(context);
        bar.setBackgroundColor(GREEN);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        body.addView(bar, MATCH_PARENT, dp(context, 40));

        LinearLayout handle = new LinearLayout(context);
        handle.setGravity(Gravity.CENTER_VERTICAL);
        handle.setPadding(dp(context, 7), 0, 0, 0);
        handle.setContentDescription("拖动小窗");
        handle.setOnTouchListener(new Drag());
        ImageView icon = new ImageView(context);
        icon.setImageResource(R.drawable.ic_launcher);
        handle.addView(icon, dp(context, 32), dp(context, 32));
        TextView title = label(context, "Gameviewer", 15, Color.WHITE, true);
        title.setSingleLine(true);
        title.setPadding(dp(context, 4), 0, 0, 0);
        handle.addView(title);
        bar.addView(handle, new LinearLayout.LayoutParams(0, MATCH_PARENT, 1));
        resize = control(bar, "放大", 0, v -> resize(!expanded));
        control(bar, "收起", 1, v -> collapse(true));
        control(bar, "关闭悬浮窗", 2, v -> service.stopSelf());

        web = new WebView(context);
        web.setBackgroundColor(PAPER);
        body.addView(web, new LinearLayout.LayoutParams(MATCH_PARENT, 0, 1));
        bubble = new ImageView(context);
        bubble.setImageResource(R.drawable.ic_launcher);
        bubble.setContentDescription("展开出牌助手");
        bubble.setOnClickListener(v -> collapse(false));
        bubble.setOnTouchListener(new Drag());
        bubble.setVisibility(View.GONE);
        root.addView(bubble, MATCH_PARENT, MATCH_PARENT);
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

    boolean isExpanded() { return expanded; }

    void resize(boolean fill) {
        expanded = fill;
        resize.setContentDescription(fill ? "恢复大小" : "放大");
        resize.invalidate();
        reflow();
    }

    void collapse(boolean fold) {
        collapsed = fold;
        bubble.setVisibility(fold ? View.VISIBLE : View.GONE);
        body.setVisibility(fold ? View.GONE : View.VISIBLE);
        reflow();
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
        if (bounds.isEmpty()) return;
        params.width = Math.min(bounds.width(), collapsed ? dp(context, 50)
                : expanded ? bounds.width() : dp(context, 364));
        params.height = Math.min(bounds.height(), collapsed ? dp(context, 50)
                : expanded ? bounds.height() : dp(context, 546));
        params.x = bounds.left + Math.round(x * (bounds.width() - params.width));
        params.y = bounds.top + Math.round(y * (bounds.height() - params.height));
        if (attached) windows.updateViewLayout(root, params);
    }

    void destroy() {
        if (attached) windows.removeViewImmediate(root);
        attached = false;
        web.removeJavascriptInterface("Android");
        web.stopLoading();
        body.removeView(web);
        web.destroy();
    }

    private final class Drag implements View.OnTouchListener {
        private final int slop = ViewConfiguration.get(context).getScaledTouchSlop();
        private int startX, startY;
        private float downX, downY;
        private boolean moved;

        @Override public boolean onTouch(View view, MotionEvent event) {
            float dx = event.getRawX() - downX;
            float dy = event.getRawY() - downY;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = event.getRawX();
                    downY = event.getRawY();
                    startX = params.x;
                    startY = params.y;
                    moved = false;
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (Math.hypot(dx, dy) > slop) moved = true;
                    if (!moved) break;
                    params.x = Math.max(bounds.left, Math.min(bounds.right - params.width, startX + Math.round(dx)));
                    params.y = Math.max(bounds.top, Math.min(bounds.bottom - params.height, startY + Math.round(dy)));
                    if (bounds.width() > params.width) x = (float) (params.x - bounds.left) / (bounds.width() - params.width);
                    if (bounds.height() > params.height) y = (float) (params.y - bounds.top) / (bounds.height() - params.height);
                    if (attached) windows.updateViewLayout(root, params);
                    break;
                case MotionEvent.ACTION_UP:
                    if (!moved) view.performClick();
                    else position.edit().putFloat("x", x).putFloat("y", y).apply();
                    break;
            }
            return true;
        }
    }

    private ImageButton control(LinearLayout bar, String description, int kind, View.OnClickListener listener) {
        ImageButton button = new ImageButton(context) {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override protected void onDraw(Canvas canvas) {
                paint.setColor(isPressed() ? ORANGE : Color.WHITE);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeCap(Paint.Cap.ROUND);
                paint.setStrokeWidth(1.7f);
                float density = getResources().getDisplayMetrics().density;
                canvas.scale(density, density);
                if (kind == 0 && expanded) {
                    canvas.drawRect(12, 16, 24, 28, paint);
                    canvas.drawLine(16, 12, 28, 12, paint);
                    canvas.drawLine(28, 12, 28, 24, paint);
                } else if (kind == 0) {
                    canvas.drawRect(13, 13, 27, 27, paint);
                } else if (kind == 1) {
                    canvas.drawLine(13, 22, 27, 22, paint);
                } else {
                    canvas.drawLine(14, 14, 26, 26, paint);
                    canvas.drawLine(14, 26, 26, 14, paint);
                }
            }
        };
        button.setBackground(null);
        button.setContentDescription(description);
        button.setOnClickListener(listener);
        bar.addView(button, dp(context, 40), MATCH_PARENT);
        return button;
    }
}
