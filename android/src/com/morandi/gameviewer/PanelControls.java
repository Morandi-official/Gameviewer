package com.morandi.gameviewer;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;
import static com.morandi.gameviewer.Ui.*;

/** Native controls stay reachable even when the web content is scrolled or showing a dialog. */
final class PanelControls {
    private enum Symbol { ADJUST, EXPAND, MINIMIZE, CLOSE }
    private final Context context;
    private final TextView title;
    private final ImageButton tune, expand;
    private final View liveDot, bubbleDot;
    private boolean expanded, live, narrow;
    final LinearLayout header;
    final FrameLayout bubble, settings;
    final View grip;

    PanelControls(Context c, FloatingPanel owner, int opacity, View.OnTouchListener drag,
                  View.OnTouchListener scale, View.OnClickListener close) {
        context = c;
        header = row();
        header.setMotionEventSplittingEnabled(false);
        header.setBackgroundColor(GREEN);
        LinearLayout handle = row();
        handle.setContentDescription("按住标题栏拖动小窗");
        handle.setOnTouchListener(drag);
        handle.addView(new View(c) {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override protected void onDraw(Canvas canvas) {
                paint.setColor(0xffb3d5c9);
                canvas.scale(getWidth() / 22f, getHeight() / 34f);
                for (int x = 9; x <= 14; x += 5) {
                    for (int y = 12; y <= 22; y += 5) canvas.drawCircle(x, y, 1.25f, paint);
                }
            }
        }, dp(c, 22), MATCH_PARENT);
        liveDot = indicator();
        handle.addView(liveDot, dp(c, 9), dp(c, 9));
        title = label(c, "Gameviewer", 12, Color.WHITE, true);
        title.setMaxLines(1);
        title.setAutoSizeTextTypeUniformWithConfiguration(8, 13, 1, TypedValue.COMPLEX_UNIT_DIP);
        handle.addView(title, new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1));
        handle.addOnLayoutChangeListener((v, l, t, r, b, oldL, oldT, oldR, oldB) -> {
            boolean small = r - l < dp(context, 82);
            if (narrow == small) return;
            narrow = small;
            updateTitle();
        });
        header.addView(handle, new LinearLayout.LayoutParams(0, MATCH_PARENT, 1));

        settings = settingsSheet(owner, opacity);
        tune = control(Symbol.ADJUST, "调整大小与不透明度", drag,
                v -> showSettings(settings.getVisibility() != View.VISIBLE));
        expand = control(Symbol.EXPAND, "展开完整牌局", drag, v -> owner.resize(!expanded));
        control(Symbol.MINIMIZE, "收起小窗", drag, v -> owner.collapse(true));
        control(Symbol.CLOSE, "关闭悬浮窗", drag, close);

        bubble = new FrameLayout(c);
        bubble.setVisibility(View.GONE);
        ImageView icon = new ImageView(c);
        icon.setImageResource(R.drawable.ic_launcher);
        bubble.addView(icon, MATCH_PARENT, MATCH_PARENT);
        bubbleDot = indicator();
        bubble.addView(bubbleDot, new FrameLayout.LayoutParams(dp(c, 15), dp(c, 15),
                Gravity.TOP | Gravity.RIGHT));
        bubble.setOnClickListener(v -> owner.collapse(false));
        bubble.setOnTouchListener(drag);
        setLive(false);

        grip = new View(c) {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            private final Path corner = new Path();
            @Override protected void onDraw(Canvas canvas) {
                canvas.scale(getWidth() / 22f, getHeight() / 22f);
                paint.setColor(isPressed() ? ORANGE : 0xffd0e1d9);
                corner.reset();
                corner.moveTo(0, 22);
                corner.lineTo(22, 0);
                corner.lineTo(22, 22);
                corner.close();
                canvas.drawPath(corner, paint);
                paint.setColor(GREEN);
                paint.setStrokeCap(Paint.Cap.ROUND);
                paint.setStrokeWidth(1.45f);
                canvas.drawLine(8, 18, 18, 8, paint);
                canvas.drawLine(13, 18, 18, 13, paint);
            }
        };
        grip.setContentDescription("向右下拖动调整小窗大小，点按打开设置");
        grip.setOnTouchListener(scale);
        grip.setOnClickListener(v -> tune.performClick());
    }

    void setLive(boolean live) {
        this.live = live;
        liveDot.setVisibility(live ? View.VISIBLE : View.GONE);
        bubbleDot.setVisibility(live ? View.VISIBLE : View.GONE);
        updateTitle();
        bubble.setContentDescription(live ? "正在识牌，点按展开" : "展开出牌助手");
    }

    private void updateTitle() {
        title.setText(live ? " 识牌中" : narrow ? "助手" : "Gameviewer");
    }

    void setExpanded(boolean fill) {
        expanded = fill;
        expand.setContentDescription(fill ? "恢复小窗" : "展开完整牌局");
        expand.invalidate();
        showSettings(false);
    }

    void showSettings(boolean show) {
        settings.setVisibility(show ? View.VISIBLE : View.GONE);
        tune.setSelected(show);
        tune.invalidate();
    }

    private LinearLayout row() {
        LinearLayout line = new LinearLayout(context);
        line.setGravity(Gravity.CENTER_VERTICAL);
        return line;
    }

    private View indicator() {
        View dot = new View(context);
        GradientDrawable bg = panel(context, 0xff7bf0aa, 20);
        bg.setStroke(dp(context, 1), GREEN);
        dot.setBackground(bg);
        return dot;
    }

    private FrameLayout settingsSheet(FloatingPanel owner, int opacity) {
        FrameLayout sheet = new FrameLayout(context);
        sheet.setBackgroundColor(PAPER);
        sheet.setVisibility(View.GONE);
        sheet.setClickable(true);
        LinearLayout form = new LinearLayout(context) {
            @Override protected void onMeasure(int width, int height) {
                int available = Math.min(MeasureSpec.getSize(width), dp(context, 320));
                super.onMeasure(MeasureSpec.makeMeasureSpec(available, MeasureSpec.EXACTLY), height);
            }
        };
        form.setOrientation(LinearLayout.VERTICAL);
        int edge = dp(context, 10);
        form.setPadding(edge, 0, edge, 0);
        sheet.addView(form, new FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.CENTER));

        LinearLayout top = row();
        TextView label = label(context, "不透明度 " + opacity + "%", 13, INK, true);
        label.setMaxLines(1);
        label.setAutoSizeTextTypeUniformWithConfiguration(10, 13, 1, TypedValue.COMPLEX_UNIT_DIP);
        top.addView(label, new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1));
        top.addView(button("完成", true, v -> showSettings(false)), dp(context, 50), MATCH_PARENT);
        form.addView(top, MATCH_PARENT, dp(context, 29));
        SeekBar slider = new SeekBar(context);
        slider.setContentDescription("不透明度，最低百分之三十");
        slider.setMax(70);
        slider.setProgress(opacity - 30);
        slider.setProgressTintList(ColorStateList.valueOf(GREEN));
        slider.setThumbTintList(ColorStateList.valueOf(GREEN));
        slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int value, boolean fromUser) {
                label.setText("不透明度 " + (30 + value) + "%");
                if (fromUser) owner.setOpacity(value + 30);
            }
            @Override public void onStartTrackingTouch(SeekBar bar) {}
            @Override public void onStopTrackingTouch(SeekBar bar) { owner.persist(); }
        });
        form.addView(slider, MATCH_PARENT, dp(context, 36));

        LinearLayout sizing = row();
        sizing.addView(label(context, "尺寸", 12, INK, true), new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1));
        TextView smaller = button("−", false, v -> owner.changeSize(-1));
        smaller.setContentDescription("缩小");
        sizing.addView(smaller, dp(context, 33), MATCH_PARENT);
        TextView larger = button("＋", false, v -> owner.changeSize(1));
        larger.setContentDescription("放大");
        sizing.addView(larger, spaced(33));
        TextView reset = button("复位", false, v -> {
            slider.setProgress(70);
            owner.reset();
        });
        reset.setContentDescription("恢复默认大小、位置和不透明度");
        sizing.addView(reset, spaced(48));
        sizing.setPadding(0, 0, dp(context, 5), 0);
        form.addView(sizing, MATCH_PARENT, dp(context, 30));
        return sheet;
    }

    private LinearLayout.LayoutParams spaced(int width) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(context, width), MATCH_PARENT);
        lp.leftMargin = dp(context, 6);
        return lp;
    }

    private TextView button(String text, boolean primary, View.OnClickListener onClick) {
        TextView button = label(context, text, text.length() == 1 ? 17 : 12,
                primary ? Color.WHITE : GREEN, true);
        button.setGravity(Gravity.CENTER);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x26000000),
                panel(context, primary ? GREEN : 0xffdeebe3, 8), null));
        button.setOnClickListener(onClick);
        return button;
    }

    private ImageButton control(Symbol kind, String description, View.OnTouchListener drag,
                                View.OnClickListener action) {
        ImageButton button = new ImageButton(context) {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override protected void onDraw(Canvas canvas) {
                canvas.scale(getWidth() / 32f, getHeight() / 34f);
                paint.setColor(isPressed() || isSelected() ? ORANGE : Color.WHITE);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeCap(Paint.Cap.ROUND);
                paint.setStrokeWidth(1.55f);
                switch (kind) {
                    case ADJUST:
                        canvas.drawLine(9, 13, 11, 13, paint);
                        canvas.drawLine(16, 13, 23, 13, paint);
                        canvas.drawCircle(13.5f, 13, 2.3f, paint);
                        canvas.drawLine(9, 21, 16, 21, paint);
                        canvas.drawLine(21, 21, 23, 21, paint);
                        canvas.drawCircle(18.5f, 21, 2.3f, paint);
                        break;
                    case EXPAND:
                        if (expanded) {
                            canvas.drawRect(9, 14, 19, 24, paint);
                            canvas.drawLine(13, 10, 23, 10, paint);
                            canvas.drawLine(23, 10, 23, 20, paint);
                        } else {
                            for (int i = 0; i < 4; i++) {
                                canvas.drawLine(9, 10, 14, 10, paint);
                                canvas.drawLine(9, 10, 9, 15, paint);
                                canvas.rotate(90, 16, 17);
                            }
                        }
                        break;
                    case MINIMIZE:
                        canvas.drawLine(9, 19, 23, 19, paint);
                        break;
                    case CLOSE:
                        canvas.drawLine(10, 11, 22, 23, paint);
                        canvas.drawLine(10, 23, 22, 11, paint);
                        break;
                }
            }
        };
        button.setBackground(null);
        button.setContentDescription(description);
        button.setOnTouchListener(drag);
        button.setOnClickListener(action);
        header.addView(button, dp(context, 32), MATCH_PARENT);
        return button;
    }
}
