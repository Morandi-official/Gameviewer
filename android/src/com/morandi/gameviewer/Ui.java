package com.morandi.gameviewer;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.widget.TextView;

final class Ui {
    static final int GREEN = 0xff114b3d;
    static final int ORANGE = 0xffffad55;
    static final int PAPER = 0xfff7f6f0;
    static final int INK = 0xff18372f;

    private Ui() {}

    static int dp(Context c, int n) {
        return Math.round(c.getResources().getDisplayMetrics().density * n);
    }

    static GradientDrawable panel(Context c, int color, int radius) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color);
        bg.setCornerRadius(dp(c, radius));
        return bg;
    }

    static TextView label(Context c, String text, int size, int color, boolean bold) {
        TextView t = new TextView(c);
        t.setText(text);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setIncludeFontPadding(false);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }
}
