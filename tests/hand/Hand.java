package com.example.hand;

import android.app.Activity;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;

/** A separate app for the emulator only. Tap once to change the visible hand. */
public final class Hand extends Activity {
    private boolean shorter;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        View table = new View(this) {
            private final Paint brush = new Paint(Paint.ANTI_ALIAS_FLAG);

            @Override protected void onDraw(Canvas canvas) {
                canvas.drawColor(0xff425a81);
                brush.setTextAlign(Paint.Align.CENTER);
                brush.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
                int w = getWidth(), h = getHeight(), stride = w / 7;
                int top = h * 7 / 10;
                String hand = shorter ? "444" : "444333";
                brush.setTextSize(stride * .55f);
                for (int i = 0; i < hand.length(); i++) {
                    int x = (w - stride * hand.length()) / 2 + i * stride;
                    brush.setColor(0xfffffdfa);
                    canvas.drawRoundRect(x + 3, top, x + stride - 3, top + stride * 1.45f, 10, 10, brush);
                    brush.setColor(i % 2 == 0 ? 0xff192a27 : 0xffd22223);
                    canvas.drawText(hand.substring(i, i + 1), x + stride * .5f, top + stride * .65f, brush);
                }
            }
        };
        table.setOnClickListener(v -> { shorter = !shorter; v.invalidate(); });
        setContentView(table);
    }
}
