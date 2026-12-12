package com.morandi.gameviewer;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;
import static com.morandi.gameviewer.Ui.*;

public final class MainActivity extends Activity {
    // The launcher and overlay share the main looper. Count started activities
    // without retaining their windows in the long-running service.
    private static int visible;
    static boolean isVisible() { return visible > 0; }

    @Override protected void onStart() {
        super.onStart();
        visible++;
    }

    @Override protected void onStop() {
        visible--;
        super.onStop();
    }

    private TextView status;
    private Button launch, stop;

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ScrollView scroll = new ScrollView(this);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            scroll.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edge = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                v.setPadding(edge.left, edge.top, edge.right, edge.bottom);
                return insets;
            });
        }
        LinearLayout page = column(22);
        int width = Math.min(dp(this, 560), getResources().getDisplayMetrics().widthPixels);
        scroll.addView(page, new FrameLayout.LayoutParams(width, WRAP_CONTENT, Gravity.CENTER_HORIZONTAL));

        LinearLayout brand = row();
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.ic_launcher);
        brand.addView(mark, dp(this, 36), dp(this, 36));
        TextView title = label(this, "Gameviewer", 21, GREEN, true);
        title.setPadding(dp(this, 10), 0, 0, 0);
        brand.addView(title, new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1));
        TextView chip = label(this, "斗地主", 13, GREEN, true);
        chip.setBackground(panel(this, 0xffdfebe2, 14));
        chip.setPadding(dp(this, 12), dp(this, 6), dp(this, 12), dp(this, 6));
        brand.addView(chip);
        add(page, brand, 0);

        LinearLayout hero = column(20);
        hero.setBackground(panel(this, GREEN, 22));
        add(hero, label(this, "悬浮出牌助手", 25, Color.WHITE, true), 0);
        status = label(this, "", 14, 0xffd4e7de, false);
        status.setLineSpacing(dp(this, 3), 1f);
        add(hero, status, 10);
        launch = button(ORANGE, INK);
        launch.setOnClickListener(v -> handleLaunch());
        add(hero, launch, 20);
        stop = button(0xff266253, Color.WHITE);
        stop.setText("关闭悬浮窗");
        stop.setOnClickListener(v -> {
            stopService(new Intent(this, OverlayService.class));
            refresh(false);
        });
        add(hero, stop, 8);
        add(page, hero, 23);

        add(page, label(this, "小窗使用指南", 18, INK, true), 28);
        step(page, "1", "开启实时识牌", "进入牌桌，点小窗的「实时识牌」，按系统提示授权一次。手牌稳定后自动更新建议。点「停止」或用通知栏结束本次识别。");
        step(page, "2", "移动、缩放和调透明度", "拖标题栏移动，拖右下角改变大小。点标题栏的调节按钮设置透明度，点减号收起。收起后识牌仍在运行。");
        step(page, "3", "让小窗避开牌面", "识别不准时，点「框选」圈出手牌或桌面牌的同一排点数。点小窗内的地主和跟牌位置可切换，点「手动」可校正。");
        TextView privacy = label(this, "授权期间屏幕画面只在本机处理，不保存或上传截屏。切换到敏感页面前请停止识牌。建议仅供参考。", 13, 0xff456458, false);
        privacy.setBackground(panel(this, 0xffe6eee7, 14));
        int p = dp(this, 14);
        privacy.setPadding(p, p, p, p);
        privacy.setLineSpacing(dp(this, 3), 1f);
        add(page, privacy, 24);
        setContentView(scroll);
    }

    @Override protected void onResume() {
        super.onResume();
        refresh(OverlayService.current != null);
    }

    private void refresh(boolean running) {
        boolean allowed = Settings.canDrawOverlays(this);
        launch.setText(!allowed ? "前往系统授权" : running ? "展开悬浮窗" : "开启悬浮窗");
        stop.setVisibility(running ? View.VISIBLE : View.GONE);
        status.setText(!allowed ? "请允许在其他应用上层显示。如果系统打开应用列表，找到 Gameviewer 斗地主并开启权限。"
            : running ? "小窗已开启，可直接回到牌桌。点小窗右上角的 × 也能关闭。"
            : "悬浮窗权限已开启。打开小窗后，切换到牌桌即可使用。");
    }

    private void handleLaunch() {
        if (!Settings.canDrawOverlays(this)) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getPackageName()));
            try {
                startActivity(settings);
            } catch (ActivityNotFoundException e) {
                Toast.makeText(this, "请在系统设置中为 Gameviewer 开启悬浮窗权限", Toast.LENGTH_LONG).show();
                startActivity(new Intent(Settings.ACTION_SETTINGS));
            }
            return;
        }
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !getPreferences(MODE_PRIVATE).getBoolean("notificationAsked", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("notificationAsked", true).apply();
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
            return;
        }
        showOverlay();
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        // A notification shortcut is optional. Dismissal is always available on the panel.
        if (requestCode == 1 && Settings.canDrawOverlays(this)) showOverlay();
    }

    private void showOverlay() {
        try {
            startForegroundService(new Intent(this, OverlayService.class));
            moveTaskToBack(true);
        } catch (RuntimeException e) {
            Toast.makeText(this, "无法开启悬浮窗，请检查系统权限或后台运行限制", Toast.LENGTH_LONG).show();
        }
    }

    private void step(LinearLayout page, String number, String name, String text) {
        LinearLayout line = row();
        line.setGravity(Gravity.TOP);
        TextView n = label(this, number, 13, GREEN, true);
        n.setBackground(panel(this, 0xffdfebe2, 14));
        n.setGravity(Gravity.CENTER);
        line.addView(n, dp(this, 28), dp(this, 28));
        LinearLayout body = column(0);
        body.setPadding(dp(this, 12), dp(this, 2), 0, 0);
        add(body, label(this, name, 16, INK, true), 0);
        TextView detail = label(this, text, 14, 0xff53675f, false);
        detail.setLineSpacing(dp(this, 3), 1f);
        add(body, detail, 6);
        line.addView(body, new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1));
        add(page, line, 18);
    }

    private LinearLayout column(int padding) {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int n = dp(this, padding);
        layout.setPadding(n, n, n, n);
        return layout;
    }

    private LinearLayout row() {
        LinearLayout layout = new LinearLayout(this);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    private void add(LinearLayout parent, View view, int above) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT);
        params.topMargin = dp(this, above);
        parent.addView(view, params);
    }

    private Button button(int bg, int fg) {
        Button button = new Button(this);
        button.setTextSize(16);
        button.setTextColor(fg);
        button.setMinHeight(dp(this, 48));
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x26000000),
            panel(this, bg, 13), null));
        return button;
    }
}
